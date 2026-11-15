// Merkezî logger. Sır olabilecek değerler yazılmadan önce maskelenir.

const REDACTIONS: Array<[RegExp, string]> = [
  [/(authorization\s*[:=]\s*)(bearer\s+)?[^\s,"'}]+/gi, '$1$2***'],
  [/\b(sk-or-v1-|sk-ant-|sk-|ghp_|gho_|xox[abp]-)[A-Za-z0-9_-]{8,}/g, '$1***'],
  [/("?(api[_-]?key|token|secret|password)"?\s*[:=]\s*"?)[^"\s,}]+/gi, '$1***']
]

export function redact(input: string): string {
  let out = input
  for (const [re, rep] of REDACTIONS) out = out.replace(re, rep)
  return out
}

function fmt(args: unknown[]): string {
  return args
    .map((a) => {
      if (a instanceof Error) return `${a.name}: ${a.message}${a.stack ? `\n${a.stack}` : ''}`
      if (typeof a === 'string') return a
      try {
        return JSON.stringify(a)
      } catch {
        return String(a)
      }
    })
    .join(' ')
}

function write(level: 'info' | 'warn' | 'error', scope: string, args: unknown[]): void {
  const line = `[${new Date().toISOString()}] [${level}] [${scope}] ${redact(fmt(args))}`
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
}

export function createLogger(scope: string) {
  return {
    info: (...a: unknown[]) => write('info', scope, a),
    warn: (...a: unknown[]) => write('warn', scope, a),
    error: (...a: unknown[]) => write('error', scope, a)
  }
}
