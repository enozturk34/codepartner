// Yerel yapay zekâ yardımcı süreçleri (TTS, ComfyUI) için asgari ortam: API anahtarları gibi sırlar aktarılmaz.
const ENV_KEEP = ['SYSTEMROOT', 'SystemRoot', 'WINDIR', 'PATH', 'Path', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'HOMEDRIVE', 'HOMEPATH', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER', 'OS', 'COMSPEC', 'ComSpec']

export function minimalEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {}
  for (const k of ENV_KEEP) {
    const v = process.env[k]
    if (v !== undefined) env[k] = v
  }
  return { ...env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', ...extra }
}
