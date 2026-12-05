// English dictionary part: lbl. Must have exactly the same keys as lbl.tr.ts.
import type { lblTr } from './lbl.tr'
export const lblEn: Record<keyof typeof lblTr, string> = {
  'lbl.cap.tool_calling': 'Tool calling',
  'lbl.cap.vision': 'Vision',
  'lbl.cap.reasoning': 'Reasoning',
  'lbl.cap.coding': 'Coding',
  'lbl.cap.architecture': 'Architecture',
  'lbl.cap.research': 'Research',
  'lbl.cap.image_generation': 'Image generation',
  'lbl.cap.image_editing': 'Image editing',
  'lbl.cap.video_generation': 'Video generation',
  'lbl.cap.audio_input': 'Audio input',
  'lbl.cap.audio_output': 'Audio output',
  'lbl.cap.tts': 'TTS',
  'lbl.cap.asr': 'ASR',
  'lbl.cap.music': 'Music',
  'lbl.cap.streaming': 'Streaming',
  'lbl.claude.latest': '(latest)',
  'lbl.claude.cliDefault': 'Claude Code (CLI default)'
}
