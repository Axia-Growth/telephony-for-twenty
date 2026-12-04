import type { CSSProperties, ReactNode } from 'react';

// Small, dependency-free UI pieces shared by the panels. Front components run
// in a sandboxed worker: plain elements and inline styles only.

export const palette = (isDark: boolean) => ({
  text: isDark ? '#ebebeb' : '#333333',
  muted: isDark ? '#999999' : '#818181',
  border: isDark ? '#333333' : '#e3e3e3',
  surface: isDark ? '#1f1f1f' : '#fafafa',
  accent: '#1961ed',
  danger: '#d1372e',
  warn: '#b26b00',
});

export const Notice = ({ tone, children, isDark }: { tone: 'info' | 'warn' | 'error'; children: ReactNode; isDark: boolean }) => {
  const c = palette(isDark);
  const color = tone === 'error' ? c.danger : tone === 'warn' ? c.warn : c.muted;
  return (
    <div style={{ color, fontSize: '13px', lineHeight: 1.4, padding: '6px 0' }} role={tone === 'info' ? undefined : 'alert'}>
      {children}
    </div>
  );
};

export const buttonStyle = (isDark: boolean, variant: 'primary' | 'secondary' = 'primary', disabled = false): CSSProperties => {
  const c = palette(isDark);
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '6px 12px',
    borderRadius: '8px',
    border: variant === 'primary' ? 'none' : `1px solid ${c.border}`,
    background: variant === 'primary' ? c.accent : 'transparent',
    color: variant === 'primary' ? '#ffffff' : c.text,
    fontSize: '13px',
    cursor: disabled ? 'default' : 'pointer',
    opacity: disabled ? 0.6 : 1,
    textDecoration: 'none',
  };
};

export const Button = ({
  isDark,
  onClick,
  disabled,
  variant,
  children,
}: {
  isDark: boolean;
  onClick: () => void;
  disabled?: boolean;
  variant?: 'primary' | 'secondary';
  children: ReactNode;
}) => (
  <button type="button" onClick={disabled ? undefined : onClick} disabled={disabled} style={buttonStyle(isDark, variant, disabled)}>
    {children}
  </button>
);

/** A real link that opens in a new top-level tab (outside Twenty's sandbox). */
export const NewTabLink = ({ href, isDark, children }: { href: string; isDark: boolean; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" style={buttonStyle(isDark, 'secondary')}>
    {children}
  </a>
);
