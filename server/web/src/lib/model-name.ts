const flashVersion = 'DeepSeek V4.1 Flash 1214';
export const deepseekVersions: ReadonlyMap<string, string> = new Map([
  ['deepseek-flash', flashVersion],
  ['deepseek-v4-flash', flashVersion],
  ['deepseek-v4-flash-vision-exp', flashVersion],
]);

const modelNames = new Map([
  ['gpt-6-luna', 'GPT-6 Luna'],
  ['gpt-6.1-terra', 'GPT-6.1 Terra'],
  ['gpt-6.1-sol', 'GPT-6.1 Sol'],
  ['gpt-6.2-sol', 'GPT-6.2 Sol'],
  ['gpt-6.3-astra', 'GPT-6.3 Astra'],
  ['gpt-5.6-sol', 'GPT-5.6 Sol'],
  ...deepseekVersions,
  ['jev-latest', 'Jev'],
]);

export function modelName(model: string | null | undefined): string {
  return model ? modelNames.get(model) ?? model : '暂无法确认';
}
