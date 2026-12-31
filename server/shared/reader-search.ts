// Trim UI padding and count Unicode code points, as the trigram tokenizer does.
export function shortKeyword(input: string) {
  const length = Array.from(input.trim()).length;
  return length > 0 && length < 3;
}
