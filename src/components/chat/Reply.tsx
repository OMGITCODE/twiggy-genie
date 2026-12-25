/** "The **Masala Dosa**" -> "The " + bold "Masala Dosa" */
function withBold(line: string) {
  return line.split(/\*\*(.+?)\*\*/).map((piece, i) => (i % 2 ? <strong key={i}>{piece}</strong> : piece));
}

/** Genie's words. The AI sometimes writes **bold** and "* " lists, so these two are shown properly. The rest is plain text. */
export function Reply({ text }: { text: string }) {
  return (
    <div className="space-y-2">
      {text.trim().split(/\n+/).map((line, i) => {
        const bullet = line.match(/^(\s*)[*•-]\s+(.*)$/);
        if (!bullet) return <p key={i}>{withBold(line)}</p>;
        return (
          <p key={i} className={`flex gap-2 ${bullet[1] ? "pl-5" : ""}`}>
            <span aria-hidden="true">•</span>
            <span>{withBold(bullet[2])}</span>
          </p>
        );
      })}
    </div>
  );
}
