import schema from '../shared/post-fetch-diagnostic-schema.json';

type Diagnostic = { version: number; stage: string; reason: string; errorType: string;
  httpStatus?: number; responseCount?: number; parseErrorCount?: number; attempt?: number; exitCode?: number;
  systemCode?: string; signal?: string; responseStatuses?: number[]; frames?: {file:string;line:number;column:number}[] };

// Collector diagnostics are untrusted input. Accept only fixed vocabulary and bounded numbers.
export function articleRefreshDiagnostic(input: unknown, fallbackStage = 'unknown'): Diagnostic {
  const value = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const result: Diagnostic = {version:1,
    stage: typeof value.stage === 'string' && schema.stages.includes(value.stage) ? value.stage : schema.stages.includes(fallbackStage) ? fallbackStage : 'unknown',
    reason: typeof value.reason === 'string' && schema.reasons.includes(value.reason) ? value.reason : 'unknown',
    errorType: typeof value.errorType === 'string' && schema.errorTypes.includes(value.errorType) ? value.errorType : 'unknown'};
  for (const [key,max] of Object.entries({httpStatus:599,responseCount:1_000_000,parseErrorCount:1_000_000,attempt:2,exitCode:255})) {
    const n=value[key];if(typeof n==='number'&&Number.isSafeInteger(n)&&n>=(key==='httpStatus'?100:0)&&n<=max)Object.assign(result,{[key]:n});
  }
  if(typeof value.systemCode==='string'&&schema.systemCodes.includes(value.systemCode))result.systemCode=value.systemCode;
  if(typeof value.signal==='string'&&schema.signals.includes(value.signal))result.signal=value.signal;
  if(Array.isArray(value.responseStatuses))result.responseStatuses=value.responseStatuses.filter((n):n is number=>typeof n==='number'&&Number.isInteger(n)&&n>=100&&n<=599).slice(0,5);
  if(Array.isArray(value.frames))result.frames=value.frames.filter(x=>x&&schema.files.includes(x.file)&&Number.isInteger(x.line)&&x.line>0&&x.line<=1_000_000&&Number.isInteger(x.column)&&x.column>0&&x.column<=100_000).slice(0,3).map(({file,line,column})=>({file,line,column}));
  return result;
}
