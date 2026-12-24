// Display preferences never change the saved source text or translation.
export const translationCardClasses = 'rounded-xl border border-ai-border bg-ai-muted px-3 py-2.5 text-ai-foreground';

function replacesBody(translation: string | undefined, replace: boolean, visible: boolean): boolean {
  return replace && visible && typeof translation === 'string' && !!translation.trim();
}

export function translatedBody(text: string, translation: string | undefined, replace: boolean, visible = true): string {
  return replacesBody(translation, replace, visible) ? translation! : text;
}

export function translatedBodyClassName(translation: string | undefined, replace: boolean, visible: boolean, original: string, density: string): string {
  return replacesBody(translation, replace, visible) ? `${translationCardClasses} ${density}` : original;
}
