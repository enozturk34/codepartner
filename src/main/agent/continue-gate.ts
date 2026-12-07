// 2.1.1: devam kapısı. Kullanıcı bir iş listesi verdiğinde küçük modeller ilk maddeyi bitirip "sıradakine geçeyim mi?"
// diye durabiliyordu. Bu görevde update_plan ile kurulan planda bitmemiş adım varsa ya da model yalnızca devam izni
// soruyorsa, bitirmesine izin verilmez ve sıradaki adıma geçmesi söylenir. Gerçek bir karar gerekiyorsa model ask_user
// kullanabilir; ilerleme olmadan art arda iki kez durursa (gerçekten takıldıysa) kapı bırakır.

const ASKS_TO_CONTINUE =
  /(devam\s+(edeyim|edelim|etmemi|etmeli\s+miyim)|sıradaki(ne)?\s.{0,60}?(geçeyim|geçelim|başlayayım|başlayalım)|(geçeyim|başlayayım|yapayım)\s+mı|shall\s+i\s+(continue|proceed|move\s+on)|should\s+i\s+(continue|proceed)|want\s+me\s+to\s+(continue|proceed))/i

export type ContinueReason = 'plan' | 'ask'

export class ContinueGate {
  private steps: { title: string; status: string }[] = []
  private nudges = 0
  private idleNudges = 0
  constructor(private readonly max = 12) {}

  /** Başarılı her araç çağrısından sonra */
  onTool(name: string, args: string, isError: boolean): void {
    if (isError) return
    this.idleNudges = 0
    if (name !== 'update_plan') return
    try {
      const a = JSON.parse(args) as { steps?: { title: string; status: string }[] }
      if (Array.isArray(a.steps)) this.steps = a.steps
    } catch {
      /* ayrıştırılamayan argüman */
    }
  }

  /** Bitmemiş plan adımları */
  remaining(): string[] {
    return this.steps.filter((s) => s.status !== 'done').map((s) => s.title)
  }

  /** Model bitirmek istiyor: devam etmesi gerekiyorsa nedeni, yoksa null */
  check(reply: string): ContinueReason | null {
    if (this.nudges >= this.max || this.idleNudges >= 2) return null
    const tail = reply.trim().slice(-600)
    const reason: ContinueReason | null = this.remaining().length ? 'plan' : ASKS_TO_CONTINUE.test(tail) ? 'ask' : null
    if (!reason) return null
    this.nudges++
    this.idleNudges++
    return reason
  }
}
