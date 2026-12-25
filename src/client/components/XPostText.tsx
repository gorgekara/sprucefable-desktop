export function XPostText({ text }: { text: string }) {
  return (
    <div className="x-post-text">
      {text.split(/\r?\n(?:[ \t]*\r?\n)+/).map((paragraph, index) => (
        <p key={index}>{paragraph}</p>
      ))}
    </div>
  );
}
