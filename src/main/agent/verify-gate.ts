// 2.1.1: görev sonu doğrulama kapısı. Ajan kod dosyası değiştirip hiç test/derleme/tip denetimi çalıştırmadan
// "bitti" derse, bitirmesine bir kez izin verilmez: doğrulamasını ya da neden doğrulayamadığını yazması istenir.
// Claude bunu kendiliğinden yapar; küçük/ücretsiz modeller çoğunlukla atlıyordu ("test çalıştırılmadı, doğrulanmadı").

const WRITE_TOOLS = new Set(['create_file', 'write_file', 'append_file', 'edit_file', 'apply_patch', 'delete_file', 'rename_file', 'move_file'])
const CODE_EXT = /\.(c|cc|cpp|cs|css|go|h|hpp|html?|java|jsx?|kt|less|m?js|cjs|php|py|rb|rs|scss|sql|svelte|swift|tsx?|mts|cts|vue|json|ya?ml|toml|gradle|sh|ps1)$/i
const VERIFY_CMD =
  /\b(test|tests|spec|vitest|jest|mocha|ava|playwright|cypress|pytest|unittest|tsc|typecheck|type-check|build|lint|eslint|ruff|mypy|flake8|check|vet|clippy|compile|phpunit|rspec)\b/i

// Yazılan programı/betiği çalıştırmak da doğrulamadır (ör. `node src/greet.ts`, `python app.py`, `go run .`)
const RUN_PROGRAM = /\b(node|nodejs|deno|bun|tsx|ts-node|python3?|py|php|ruby|java|dotnet\s+run|go\s+run|cargo\s+run)\s+\S/i

function pathsOf(name: string, args: string): string[] {
  let a: Record<string, unknown>
  try {
    a = JSON.parse(args) as Record<string, unknown>
  } catch {
    return []
  }
  if (name === 'apply_patch') {
    const patch = String(a.patch ?? a.diff ?? '')
    return [...patch.matchAll(/^(?:\+\+\+|---|\*\*\* (?:Update|Add|Delete) File:)\s+(?:[ab]\/)?(\S+)/gm)].map((m) => m[1]!)
  }
  return [a.path, a.from, a.to, a.source, a.destination].filter((p): p is string => typeof p === 'string')
}

export class VerifyGate {
  private dirty = false
  private nudged = false

  /** Başarıyla çalışan her araç çağrısından sonra */
  onTool(name: string, args: string, isError: boolean): void {
    if (isError) return
    if (WRITE_TOOLS.has(name)) {
      const paths = pathsOf(name, args)
      if (name === 'apply_patch' && !paths.length) this.dirty = true
      else if (paths.some((p) => CODE_EXT.test(p))) this.dirty = true
      return
    }
    if (name === 'run_command' || name === 'send_terminal_input' || name === 'start_terminal_session') {
      let cmd = ''
      try {
        const a = JSON.parse(args) as { command?: string; input?: string }
        cmd = a.command ?? a.input ?? ''
      } catch {
        /* ayrıştırılamayan argüman */
      }
      // Değişiklikten SONRA çalıştırılan doğrulama komutu kapıyı açar (başarısız olsa da: sonucu model görmüştür)
      if (VERIFY_CMD.test(cmd) || RUN_PROGRAM.test(cmd)) this.dirty = false
    }
  }

  /** Model bitirmek istiyor: kod değişmiş ve sonrasında doğrulanmamışsa (yalnızca bir kez) true */
  shouldNudge(): boolean {
    if (!this.dirty || this.nudged) return false
    this.nudged = true
    return true
  }
}
