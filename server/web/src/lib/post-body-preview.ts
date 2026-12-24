// Match the rendered overflow used by both the disclosure and the row click.
// A small tolerance avoids controls caused only by fractional line-height rounding.
export function postBodyIsClipped(body: Pick<HTMLElement, 'scrollHeight' | 'clientHeight'> | null | undefined): boolean {
  return !!body && body.scrollHeight > body.clientHeight + 3;
}
