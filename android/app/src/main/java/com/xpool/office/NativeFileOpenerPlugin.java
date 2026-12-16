package com.xpool.office;

import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;
import androidx.core.content.FileProvider;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.List;

@CapacitorPlugin(name = "NativeFileOpener")
public class NativeFileOpenerPlugin extends Plugin {

    @PluginMethod
    public void openFile(PluginCall call) {
        String fileUrl = call.getString("url");
        String fileName = call.getString("fileName");
        String mimeType = call.getString("mimeType");

        if (fileUrl == null || fileUrl.trim().isEmpty()) {
            call.reject("File URL is required");
            return;
        }

        new Thread(() -> {
            try {
                File targetFile;

                // Handle local file / content URI vs Remote URL
                if (fileUrl.startsWith("file://")) {
                    targetFile = new File(Uri.parse(fileUrl).getPath());
                } else if (fileUrl.startsWith("content://")) {
                    Uri contentUri = Uri.parse(fileUrl);
                    String resolvedMime = getResolvedMime(fileName, mimeType);
                    launchChooser(contentUri, resolvedMime, call);
                    return;
                } else {
                    // Remote HTTP/HTTPS URL -> Download & Cache locally
                    String resolvedMime = getResolvedMime(fileName, mimeType);
                    String safeName = getSafeFileName(fileUrl, fileName, resolvedMime);

                    File cacheDir = new File(getContext().getCacheDir(), "documents");
                    if (!cacheDir.exists()) {
                        cacheDir.mkdirs();
                    }
                    targetFile = new File(cacheDir, safeName);

                    // If file does not exist or is empty, download it
                    if (!targetFile.exists() || targetFile.length() == 0) {
                        downloadRemoteFile(fileUrl, targetFile);
                    }
                }

                if (!targetFile.exists() || targetFile.length() == 0) {
                    call.reject("Downloaded file is empty or missing");
                    return;
                }

                // Generate Content URI via Android FileProvider
                String authority = getContext().getPackageName() + ".fileprovider";
                Uri contentUri = FileProvider.getUriForFile(getContext(), authority, targetFile);

                String resolvedMime = getResolvedMime(
                        targetFile.getName(),
                        mimeType
                );

                launchChooser(contentUri, resolvedMime, call);

            } catch (Exception e) {
                e.printStackTrace();
                call.reject("Error in NativeFileOpener: " + e.getMessage());
            }
        }).start();
    }

    private void downloadRemoteFile(String initialUrl, File destination) throws Exception {
        String currentUrl = initialUrl;
        int redirectCount = 0;
        final int MAX_REDIRECTS = 5;

        while (redirectCount < MAX_REDIRECTS) {
            URL url = new URL(currentUrl);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(25000);
            conn.setReadTimeout(25000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36");
            conn.connect();

            int statusCode = conn.getResponseCode();
            if (statusCode == HttpURLConnection.HTTP_MOVED_PERM 
                    || statusCode == HttpURLConnection.HTTP_MOVED_TEMP 
                    || statusCode == 307 
                    || statusCode == 308) {
                String newUrl = conn.getHeaderField("Location");
                if (newUrl != null && !newUrl.isEmpty()) {
                    currentUrl = newUrl;
                    redirectCount++;
                    conn.disconnect();
                    continue;
                }
            }

            if (statusCode == HttpURLConnection.HTTP_OK) {
                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(destination)) {
                    byte[] buf = new byte[8192];
                    int len;
                    while ((len = in.read(buf)) != -1) {
                        out.write(buf, 0, len);
                    }
                    out.flush();
                }
                conn.disconnect();
                return;
            } else {
                conn.disconnect();
                throw new Exception("HTTP download error: " + statusCode);
            }
        }

        throw new Exception("Too many redirects downloading file");
    }

    private void launchChooser(Uri contentUri, String resolvedMime, PluginCall call) {
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                Intent viewIntent = new Intent(Intent.ACTION_VIEW);
                viewIntent.setDataAndType(contentUri, resolvedMime);
                viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                viewIntent.setClipData(ClipData.newRawUri("", contentUri));

                // Query candidate apps to grant explicit URI permission
                PackageManager pm = getContext().getPackageManager();
                List<ResolveInfo> resInfoList = pm.queryIntentActivities(viewIntent, PackageManager.MATCH_DEFAULT_ONLY);
                if (resInfoList == null || resInfoList.isEmpty()) {
                    resInfoList = pm.queryIntentActivities(viewIntent, 0);
                }

                if (resInfoList != null) {
                    for (ResolveInfo resolveInfo : resInfoList) {
                        if (resolveInfo.activityInfo != null && resolveInfo.activityInfo.packageName != null) {
                            getContext().grantUriPermission(
                                    resolveInfo.activityInfo.packageName,
                                    contentUri,
                                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                            );
                        }
                    }
                }

                // Launch Android Native "Open with" Chooser
                Intent chooser = Intent.createChooser(viewIntent, "Open with");
                chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

                getContext().startActivity(chooser);
                call.resolve();
            } catch (Exception e) {
                e.printStackTrace();
                Toast.makeText(getContext(), "No app found to open this document", Toast.LENGTH_SHORT).show();
                call.reject("No app installed to handle " + resolvedMime);
            }
        });
    }

    private String getSafeFileName(String url, String fileName, String resolvedMime) {
        String baseName = null;
        if (fileName != null && !fileName.trim().isEmpty()) {
            baseName = fileName.trim().replaceAll("[^a-zA-Z0-9._-]", "_");
        }
        if (baseName == null || baseName.isEmpty()) {
            try {
                String path = new URL(url).getPath();
                int lastSlash = path.lastIndexOf('/');
                if (lastSlash >= 0 && lastSlash < path.length() - 1) {
                    baseName = path.substring(lastSlash + 1).replaceAll("[^a-zA-Z0-9._-]", "_");
                }
            } catch (Exception ignored) {}
        }
        if (baseName == null || baseName.isEmpty()) {
            baseName = "document_" + System.currentTimeMillis();
        }

        // Ensure extension exists
        if (!baseName.contains(".")) {
            String ext = getExtensionForMime(resolvedMime);
            baseName += ext;
        }

        return baseName;
    }

    private String getExtensionForMime(String mime) {
        if (mime == null) return ".pdf";
        if (mime.contains("presentation") || mime.contains("powerpoint")) return ".pptx";
        if (mime.contains("spreadsheet") || mime.contains("excel")) return ".xlsx";
        if (mime.contains("word") || mime.contains("msword")) return ".docx";
        if (mime.contains("pdf")) return ".pdf";
        if (mime.contains("text/plain")) return ".txt";
        if (mime.contains("text/csv")) return ".csv";
        if (mime.contains("jpeg")) return ".jpg";
        if (mime.contains("png")) return ".png";
        return ".pdf";
    }

    private String getResolvedMime(String name, String mime) {
        if (name != null) {
            String lower = name.toLowerCase().trim();
            // PowerPoint
            if (lower.endsWith(".ppt")) return "application/vnd.ms-powerpoint";
            if (lower.endsWith(".pptx")) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
            if (lower.endsWith(".pps")) return "application/vnd.ms-powerpoint";
            if (lower.endsWith(".ppsx")) return "application/vnd.openxmlformats-officedocument.presentationml.slideshow";
            // Word
            if (lower.endsWith(".doc")) return "application/msword";
            if (lower.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            // Excel
            if (lower.endsWith(".xls")) return "application/vnd.ms-excel";
            if (lower.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            // PDF
            if (lower.endsWith(".pdf")) return "application/pdf";
            // Text
            if (lower.endsWith(".txt")) return "text/plain";
            if (lower.endsWith(".csv")) return "text/csv";
            // Images
            if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
            if (lower.endsWith(".png")) return "image/png";
            if (lower.endsWith(".webp")) return "image/webp";
        }
        if (mime != null && !mime.trim().isEmpty() && !mime.equals("application/octet-stream") && !mime.equals("*/*")) {
            return mime;
        }
        return "application/pdf";
    }
}
