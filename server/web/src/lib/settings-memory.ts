import { useState, type Dispatch, type SetStateAction } from 'react';

// Only non-form UI state belongs here. A new history entry gets a fresh map.
// Nothing is serialized into browser storage, history, or query parameters.
export type SettingsMemory = Map<string, unknown>;

export function useSettingsField<T>(
  memory: SettingsMemory | undefined, key: string, initial: T,
): [T, Dispatch<SetStateAction<T>>] {
  const [local, setLocal] = useState({ value: initial });
  const read = () => memory?.has(key) ? memory.get(key) as T : memory ? initial : local.value;
  return [read(), next => {
    const value = typeof next === 'function' ? (next as (previous:T) => T)(read()) : next;
    memory?.set(key, value);
    setLocal({value});
  }];
}
