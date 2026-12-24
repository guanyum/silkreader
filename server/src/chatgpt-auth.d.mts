export class ChatGPTAuthError extends Error {
  constructor(code: string, message: string);
  code: string;
}
export type ChatGPTCredential = {
  clientId: string;
  hostId: string;
  subject: string;
  accessToken: string;
  refreshToken: string;
  scope: string;
  expiresAt: number;
  earliestRefreshAt: number | null;
};
export function readCredential(file: string): ChatGPTCredential;
export function credentialAvailable(file: string): boolean;
export function chatGPTCredential(file: string, options?: {request?: typeof fetch; now?: () => number}): Promise<ChatGPTCredential>;
export function prepareChatGPTBinding(file: string, port?: number): Promise<{
  authorizeUrl: string; accepts(url: URL): boolean; finish(url: URL, verify?: (accessToken: string) => Promise<void>): Promise<void>;
}>;
