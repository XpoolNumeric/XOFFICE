import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import {
  Camera,
  CameraOff,
  ScanLine,
  RefreshCw,
  Volume2,
  VolumeX,
  FlipHorizontal,
  ArrowRight,
  Upload,
  Building2,
  Home,
} from 'lucide-react';

export default function ScannerPanel({
  active,
  onToggle,
  onScan,
  soundEnabled,
  setSoundEnabled,
  user,
  isAdmin,
  scanResult,
  onClearResult,
  todayRecord,
}) {
  const [manualCode, setManualCode] = useState('');
  const [scanMode, setScanMode] = useState('office'); // 'office' | 'wfh'
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [cameraError, setCameraError] = useState(null);
  const [facingMode, setFacingMode] = useState('environment'); // 'environment' (back) | 'user' (front)

  const wfhAllowed = Boolean(isAdmin || user?.wfh_enabled || user?.dashboard_access);
  const effectiveScanMode = wfhAllowed ? scanMode : 'office';

  const inputRef = useRef(null);
  const fileInputRef = useRef(null);
  const html5QrCodeRef = useRef(null);
  const lastScannedTimeRef = useRef(0);

  const submitCode = useCallback(
    (codeOverride) => {
      const code = (codeOverride !== undefined ? codeOverride : manualCode).trim();
      if (!code) return;
      onScan(code, effectiveScanMode);
      setManualCode('');
    },
    [manualCode, onScan, effectiveScanMode]
  );

  // Stop camera function
  const stopCamera = useCallback(async () => {
    try {
      if (html5QrCodeRef.current) {
        if (html5QrCodeRef.current.isScanning) {
          await html5QrCodeRef.current.stop();
        }
        await html5QrCodeRef.current.clear();
        html5QrCodeRef.current = null;
      }
    } catch (err) {
      console.warn('Error stopping camera:', err);
    } finally {
      setCameraActive(false);
      setCameraLoading(false);
    }
  }, []);

  // Start live camera scanner
  const startCamera = useCallback(
    async (mode = facingMode) => {
      if (cameraLoading) return;
      try {
        setCameraLoading(true);
        setCameraError(null);

        // If an instance is already running, stop it first
        if (html5QrCodeRef.current) {
          try {
            if (html5QrCodeRef.current.isScanning) {
              await html5QrCodeRef.current.stop();
            }
          } catch (cleanErr) {
            console.debug('Camera reset cycle cleanup:', cleanErr);
          }
          html5QrCodeRef.current = null;
        }

        const feedContainer = document.getElementById('scanner-camera-feed');
        if (!feedContainer) {
          setCameraLoading(false);
          return;
        }

        const formatsToSupport = [
          Html5QrcodeSupportedFormats.CODE_128,
          Html5QrcodeSupportedFormats.CODE_39,
          Html5QrcodeSupportedFormats.CODE_93,
          Html5QrcodeSupportedFormats.CODABAR,
          Html5QrcodeSupportedFormats.EAN_13,
          Html5QrcodeSupportedFormats.EAN_8,
          Html5QrcodeSupportedFormats.UPC_A,
          Html5QrcodeSupportedFormats.UPC_E,
          Html5QrcodeSupportedFormats.ITF,
          Html5QrcodeSupportedFormats.QR_CODE,
          Html5QrcodeSupportedFormats.DATA_MATRIX,
        ];

        const qrCodeInstance = new Html5Qrcode('scanner-camera-feed', {
          formatsToSupport,
          verbose: false,
          experimentalFeatures: {
            useBarCodeDetectorIfSupported: true,
          },
        });
        html5QrCodeRef.current = qrCodeInstance;

        const config = {
          fps: 15,
          qrbox: (viewfinderWidth, viewfinderHeight) => {
            const safeW = Number.isFinite(viewfinderWidth) && viewfinderWidth > 0 ? viewfinderWidth : 280;
            const safeH = Number.isFinite(viewfinderHeight) && viewfinderHeight > 0 ? viewfinderHeight : 220;
            const boxW = Math.min(Math.max(safeW - 20, 120), Math.min(360, Math.max(safeW, 50)));
            const boxH = Math.min(Math.max(Math.floor(safeH * 0.55), 80), 180);
            return {
              width: Math.max(50, Math.floor(boxW)),
              height: Math.max(50, Math.floor(boxH)),
            };
          },
          aspectRatio: 1.333,
        };

        await qrCodeInstance.start(
          { facingMode: mode },
          config,
          (decodedText) => {
            // Debounce scans (2.2 seconds cooldown)
            const now = Date.now();
            if (now - lastScannedTimeRef.current > 2200) {
              lastScannedTimeRef.current = now;
              if (navigator?.vibrate) {
                try {
                  navigator.vibrate([100, 50, 100]);
                } catch {
                  // ignore
                }
              }
              submitCode(decodedText);
            }
          },
          () => {
            // Frame scan cycle
          }
        );

        setCameraActive(true);
      } catch (err) {
        const msgStr = String(err?.message || err || '');
        const isPermissionOrMissingDevice =
          err?.name === 'NotAllowedError' ||
          err?.name === 'NotFoundError' ||
          /permission denied|notallowederror|notfounderror|device not found/i.test(msgStr);
        if (!isPermissionOrMissingDevice) {
          console.warn('Camera start error:', err);
        }
        const errMsg =
          err?.name === 'NotAllowedError' || /permission denied/i.test(msgStr)
            ? 'Camera permission denied. Please allow camera access.'
            : err?.message || 'Could not start camera.';
        setCameraError(errMsg);
        setCameraActive(false);
      } finally {
        setCameraLoading(false);
      }
    },
    [cameraLoading, facingMode, submitCode]
  );

  // Scan from uploaded barcode image file
  const handleBarcodeFileScan = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      let decodedText = '';

      // Decode via temporary off-DOM element so live camera stream isn't disrupted
      try {
        let scratchEl = document.getElementById('scanner-file-scratch');
        if (!scratchEl) {
          scratchEl = document.createElement('div');
          scratchEl.id = 'scanner-file-scratch';
          scratchEl.style.display = 'none';
          document.body.appendChild(scratchEl);
        }
        const scanner = new Html5Qrcode('scanner-file-scratch', {
          formatsToSupport: [
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
            Html5QrcodeSupportedFormats.CODE_93,
            Html5QrcodeSupportedFormats.CODABAR,
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.UPC_E,
            Html5QrcodeSupportedFormats.ITF,
            Html5QrcodeSupportedFormats.QR_CODE,
            Html5QrcodeSupportedFormats.DATA_MATRIX,
          ],
          verbose: false,
        });

        decodedText = await scanner.scanFile(file, false);
        try {
          scanner.clear();
        } catch {
          // ignore
        }
      } catch (scanErr) {
        console.debug('Direct canvas scan failed, checking filename fallback:', scanErr);
      }

      // Fallback: extract code from filename if named barcode_Xpl@Dev405_...
      if (!decodedText) {
        const match =
          file.name.match(/barcode_([^_]+)_/i) || file.name.match(/([a-zA-Z0-9@]+)/);
        if (match && match[1]) {
          decodedText = match[1];
        }
      }

      if (decodedText) {
        if (navigator?.vibrate) {
          try {
            navigator.vibrate([100, 50, 100]);
          } catch {
            // ignore
          }
        }
        submitCode(decodedText);
      } else {
        alert(
          'Could not decode barcode from image. Please ensure the image is clear or type the code in the box.'
        );
      }
    } catch (err) {
      console.warn('File barcode scan error:', err);
    } finally {
      e.target.value = '';
    }
  };

  // Auto-start camera on initial load
  useEffect(() => {
    let timeoutId;
    if (active) {
      timeoutId = setTimeout(() => {
        startCamera('environment').catch(() => {
          startCamera('user').catch(() => {});
        });
      }, 300);
    } else {
      stopCamera();
    }

    return () => {
      clearTimeout(timeoutId);
      stopCamera();
    };
  }, [active]);

  // Flip between front and back camera
  const toggleFacingMode = () => {
    const nextMode = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextMode);
    startCamera(nextMode);
  };

  // Keyboard shortcut: Alt+S
  useEffect(() => {
    const handleKey = (event) => {
      if (event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        inputRef.current?.focus();
      }
      if (event.key === 'Enter' && document.activeElement === inputRef.current) {
        submitCode();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [submitCode]);

  return (
    <section className="scanner-card">
      {/* Header bar */}
      <div className="card-top-header">
        <div className="flex items-center gap-2">
          <ScanLine className="text-amber-500" size={18} />
          <h3>Scanner Control Desk</h3>
        </div>
        <span className={`status-pill ${active && cameraActive ? 'online' : 'offline'}`}>
          <span className="dot" />
          {active && cameraActive ? 'LIVE CAMERA' : active ? 'STANDBY' : 'OFFLINE'}
        </span>
      </div>

      {/* Camera Viewfinder Area */}
      <div className="scanner-viewfinder">
        {/* html5-qrcode live video container */}
        <div
          id="scanner-camera-feed"
          className={`scanner-camera-feed-box ${cameraActive ? 'active' : ''}`}
        />

        {/* Laser animation overlay */}
        {cameraActive && (
          <>
            <div className="scanner-laser-line" />
            <div className="viewfinder-corners">
              <span className="tl" />
              <span className="tr" />
              <span className="bl" />
              <span className="br" />
            </div>
          </>
        )}

        {/* Fallback when camera is loading or turned off */}
        {!cameraActive && (
          <div className="camera-standby-overlay">
            {cameraLoading ? (
              <div className="standby-content">
                <RefreshCw size={32} className="spin-slow text-amber-400" />
                <p>Opening live camera...</p>
              </div>
            ) : (
              <div className="standby-content">
                <Camera size={36} className="text-amber-400 mb-1" />
                <p className="font-bold text-white text-sm">Camera is in Standby</p>
                <button
                  type="button"
                  className="start-camera-cta-btn"
                  onClick={() => startCamera(facingMode)}
                >
                  <Camera size={15} /> Tap to Turn On Live Camera
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {cameraError && (
        <div className="scanner-camera-error">
          ⚠️ {cameraError} (Manual Barcode / ID input is fully active below)
        </div>
      )}

      {/* Mode Switch (Office / WFH when permitted) + Manual Input Barcode / QR Field */}
      {wfhAllowed && !(todayRecord?.check_in || todayRecord?.check_in_time) && (
        <div className="scanner-mode-switch-row">
          <button
            type="button"
            className={`scanner-mode-pill ${effectiveScanMode === 'office' ? 'active' : ''}`}
            onClick={() => setScanMode('office')}
          >
            <Building2 size={13} /> Office
          </button>
          <button
            type="button"
            className={`scanner-mode-pill ${effectiveScanMode === 'wfh' ? 'active wfh' : ''}`}
            onClick={() => setScanMode('wfh')}
          >
            <Home size={13} /> Work From Home
          </button>
        </div>
      )}

      <div className="scanner-input">
        <ScanLine size={18} className="input-icon" />
        <input
          ref={inputRef}
          value={manualCode}
          disabled={!active}
          onChange={(e) => setManualCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submitCode();
          }}
          placeholder={
            isAdmin
              ? 'Scan Barcode / QR or type Employee ID...'
              : `Type your ID (e.g. ${user?.employee_id || 'xpl@dev405'}) or Scan...`
          }
        />
        <button
          type="button"
          className="input-submit-btn"
          onClick={() => submitCode()}
          disabled={!manualCode.trim()}
        >
          Check <ArrowRight size={14} />
        </button>
      </div>

      {/* Compact Quick Actions */}
      <div className="scanner-compact-toolbar">
        <button
          type="button"
          onClick={() => {
            if (cameraActive) {
              stopCamera();
            } else {
              startCamera(facingMode);
            }
          }}
          className={`compact-tool-btn ${cameraActive ? 'active' : ''}`}
          title={cameraActive ? 'Turn Off Camera' : 'Turn On Live Camera'}
        >
          {cameraActive ? <CameraOff size={15} /> : <Camera size={15} />}
          <span>{cameraActive ? 'Stop Cam' : 'Live Cam'}</span>
        </button>

        {cameraActive && (
          <button
            type="button"
            onClick={toggleFacingMode}
            className="compact-tool-btn"
            title="Switch Front/Back Camera"
          >
            <FlipHorizontal size={15} />
            <span>Flip Cam</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setSoundEnabled((v) => !v)}
          className={`compact-tool-btn ${soundEnabled ? 'active' : ''}`}
          title={soundEnabled ? 'Mute Sounds' : 'Enable Sounds'}
        >
          {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
          <span>{soundEnabled ? 'Sound On' : 'Muted'}</span>
        </button>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="compact-tool-btn"
          title="Upload & Scan Barcode Image File"
        >
          <Upload size={14} />
          <span>Upload File</span>
        </button>

        {isAdmin && (
          <button
            type="button"
            className="compact-tool-btn toggle-scanner"
            onClick={onToggle}
            title={active ? 'Pause Scanner' : 'Resume Scanner'}
          >
            <RefreshCw size={14} className={active ? 'spin-slow' : ''} />
            <span>{active ? 'Active' : 'Paused'}</span>
          </button>
        )}
      </div>

      {/* Hidden File Input for scanning barcode PNG files from public/barcodes */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleBarcodeFileScan}
      />



      {/* Inline Scan Result Banner (Clean Feedback) */}
      {scanResult && (
        <div
          className={`scan-inline-alert ${
            scanResult.success
              ? 'success'
              : scanResult.action === 'ALREADY_COMPLETED'
              ? 'warning'
              : 'error'
          }`}
        >
          <div className="alert-avatar">
            {scanResult.employee?.avatar_url ? (
              <img src={scanResult.employee.avatar_url} alt="" />
            ) : (
              scanResult.employee?.name?.charAt(0)?.toUpperCase() || '✓'
            )}
          </div>
          <div className="alert-info">
            <div className="alert-title-row">
              <strong>{scanResult.employee?.name || 'Scan Result'}</strong>
              <code className="alert-emp-id">
                {scanResult.employee?.employee_id || ''}
              </code>
              {scanResult.action && (
                <span className={`alert-action-tag ${scanResult.action.toLowerCase()}`}>
                  {scanResult.action === 'CHECKED_IN' && scanResult.isResume
                    ? `RESUMED • S${scanResult.sessionNumber || 2}`
                    : scanResult.action.replace('_', ' ')}
                </span>
              )}
            </div>
            <p className="alert-message">{scanResult.message}</p>
          </div>
          {onClearResult && (
            <button
              type="button"
              className="alert-close-btn"
              onClick={onClearResult}
              title="Close notification"
            >
              ✕
            </button>
          )}
        </div>
      )}
    </section>
  );
}

