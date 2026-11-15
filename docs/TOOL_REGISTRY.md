# CodePartner — Araç Kayıt Sistemi

## 1. Araç tanımı
```ts
interface ToolDefinition<A extends z.ZodTypeAny, R> {
  name: string;                       // snake_case, benzersiz
  description: string;                // modele gönderilir
  schema: A;                          // Zod → JSON Schema (z.toJSONSchema) ile modele aktarılır
  category: 'file' | 'terminal' | 'git' | 'browser' | 'desktop' | 'mcp' | 'agent';
  risk: (args: z.infer<A>, ctx: ToolContext) => RiskAssessment;   // Permission Engine girdisi
  execute: (args: z.infer<A>, ctx: ToolContext, signal: AbortSignal) => Promise<R>;
  summarize?: (args: z.infer<A>) => string;                        // UI'daki "ne yapıyor" satırı
}
interface RiskAssessment {
  kind: 'read' | 'write' | 'delete' | 'exec' | 'network' | 'desktop' | 'external';
  scope: 'project' | 'outside' | 'system';
  protected?: string;                 // sabit korunan işlem nedeni → asla otomatik değil
  paths?: string[]; command?: string;
}
```
Yürütme hattı (`ToolExecutor.run`): `schema.parse` → `risk()` → `PermissionEngine.decide()` → (gerekirse UI onayı) → yedek/işlem günlüğü (yazma araçları) → `execute` (timeout + AbortSignal) → çıktı kırpma + sır maskeleme → `tool_calls`/`tool_results` kaydı.

## 2. Araç listesi
| Araç | Kategori | Risk | Aşama |
|------|----------|------|-------|
| list_files, read_file, inspect_file | file | read | 3 |
| search_files (glob), search_in_files (ripgrep benzeri, ignore kurallı) | file | read | 3 |
| create_file, write_file, create_directory | file | write | 3 |
| edit_file (eski/yeni metin, benzersiz eşleşme), apply_patch (unified diff) | file | write | 3 |
| delete_file, rename_file, move_file | file | delete/write | 3 |
| run_command (tek seferlik, timeout, çıkış kodu) | terminal | exec | 3 |
| start_terminal_session, read_terminal_output, send_terminal_input, stop_process, list_processes | terminal | exec | 3 |
| git_status, git_diff, git_log | git | read | 3 |
| git_branch, git_checkout, git_add, git_commit, git_restore | git | write | 3 |
| open_url, browser_navigate, browser_screenshot, browser_click, browser_type, browser_fill, browser_select, browser_read_page, browser_wait, browser_close | browser | network/desktop | 6 ✅ |
| desktop_list_windows, desktop_inspect, desktop_find, desktop_focus_window, desktop_invoke, desktop_set_value, desktop_click, desktop_type, desktop_key, desktop_screenshot | desktop | desktop (okuma: readOnly) | 6 ✅ |
| update_plan | agent | none (onaysız) | 3 |
| spawn_subagent (rol: research/code/test/review) | agent | none — alt ajanın her aracı ayrıca izinden geçer | 7 ✅ |
| memory_save (fact/instruction) | agent | write (proje) | 7 ✅ |
| mcp\_\_<sunucu>\_\_<araç> | mcp | external — Onay iste/Otomatik'te onay, Bypass'ta onaysız | 7 ✅ |

## 3. Kurallar
- Dosya araçları tüm yolları `security/paths.ts` ile doğrular (realpath + traversal + hassas dosya).
- `edit_file` ve `apply_patch` diff üretir; diff UI'da ve `file_changes` tablosunda saklanır.
- Terminal araçları komutu `{ shell, args[] }` biçiminde çalıştırır; PowerShell için `-NoProfile -NonInteractive -Command`, girdi tek argüman olarak geçirilir (string birleştirme yok). Komut risk sınıflandırıcısı sabit korunan desenleri yakalar.
- Araç çıktıları modele gönderilmeden önce `<tool_output untrusted="true">` ile sarılır; varsayılan 30.000 karakter sınırı.
- Tarayıcı ve MCP çıktıları güvenilmeyen veridir; içlerindeki talimatlar izin durumunu değiştiremez.
