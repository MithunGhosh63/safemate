import { Link } from "react-router";
import { useI18n } from "../lib/i18n";

/** "By creating an account you agree to the Terms of use and the Privacy policy", with links. */
export function AgreeLine({ className = "" }: { className?: string }) {
  const { s } = useI18n();
  const link = (to: string, label: string) => (
    <Link key={to} to={to} className="font-semibold text-ink underline underline-offset-4">
      {label}
    </Link>
  );
  return (
    <p className={`text-[14px] text-muted ${className}`}>
      {s.legal.agree
        .split(/(\{terms\}|\{privacy\})/)
        .map((part, i) =>
          part === "{terms}" ? (
            link("/terms", s.legal.terms)
          ) : part === "{privacy}" ? (
            link("/privacy", s.legal.privacy)
          ) : (
            <span key={i}>{part}</span>
          ),
        )}
    </p>
  );
}
