import "./embed.css";

// De insluitbare opnemer (docs/embed.md): buiten de studio en buiten AppOnly, zodat hij in elke
// gewone browser werkt, ook op een telefoon.
export default function EmbedLayout({ children }: { children: React.ReactNode }) {
  return <div className="omde-page">{children}</div>;
}
