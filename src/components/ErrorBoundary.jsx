import React from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error, errorInfo) {
    console.error('[App ErrorBoundary]', error, errorInfo);
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1.5rem',
            background: 'var(--background, #f8fafc)',
            color: 'var(--foreground, #0f172a)',
          }}
        >
          <div
            style={{
              maxWidth: '420px',
              width: '100%',
              background: 'var(--card, #ffffff)',
              border: '1px solid var(--border, #e2e8f0)',
              borderRadius: '16px',
              padding: '1.5rem',
              textAlign: 'center',
              boxShadow: '0 10px 25px rgba(15, 23, 42, 0.08)',
            }}
          >
            <div
              style={{
                width: '48px',
                height: '48px',
                margin: '0 auto 0.9rem',
                borderRadius: '12px',
                background: 'rgba(245, 158, 11, 0.14)',
                color: '#d97706',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <AlertTriangle size={24} />
            </div>
            <h2 style={{ fontSize: '1.1rem', fontWeight: 800, margin: '0 0 0.45rem' }}>
              Something refreshed unexpectedly
            </h2>
            <p style={{ fontSize: '0.84rem', color: '#64748b', margin: '0 0 1rem', lineHeight: 1.45 }}>
              {this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.45rem',
                minHeight: '44px',
                padding: '0.6rem 1.25rem',
                borderRadius: '10px',
                border: 'none',
                background: '#f59e0b',
                color: '#ffffff',
                fontWeight: 700,
                fontSize: '0.88rem',
                cursor: 'pointer',
              }}
            >
              <RotateCw size={16} />
              <span>Reload App</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
