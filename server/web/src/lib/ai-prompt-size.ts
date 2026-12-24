export function aiPromptHeight(scrollHeight: number, borderHeight: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, scrollHeight + borderHeight));
}

export function resizeAiPrompt(input: HTMLTextAreaElement) {
  const style = getComputedStyle(input);
  const minimum = Number.parseFloat(style.minHeight) || 40;
  const maximum = Number.parseFloat(style.maxHeight) || 128;
  const border = (Number.parseFloat(style.borderTopWidth) || 0) + (Number.parseFloat(style.borderBottomWidth) || 0);
  input.style.height = '0px';
  input.style.height = `${aiPromptHeight(input.scrollHeight, border, minimum, maximum)}px`;
}
