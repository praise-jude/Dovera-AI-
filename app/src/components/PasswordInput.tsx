import { useState, type CSSProperties } from "react";

// A password box with an eye button to show or hide what was typed.
export function PasswordInput(props: { value: string; onChange: (v: string) => void; placeholder?: string; autoComplete?: string; style?: CSSProperties; "aria-label"?: string }) {
  const [show, setShow] = useState(false);
  const { style, onChange, ...rest } = props;
  return (
    <div className="password-wrap" style={style}>
      <input {...rest} className="text-input" type={show ? "text" : "password"} onChange={(e) => onChange(e.target.value)}
        autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-label={props["aria-label"] ?? props.placeholder ?? "Password"} />
      <button type="button" className="password-eye" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}>
        {show ? (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" /><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" /><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" /><line x1="1" y1="1" x2="23" y2="23" />
          </svg>
        ) : (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
          </svg>
        )}
      </button>
    </div>
  );
}
