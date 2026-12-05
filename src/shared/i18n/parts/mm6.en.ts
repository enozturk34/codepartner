// English dictionary part: mm6. Must have exactly the same keys as mm6.tr.ts.
import type { mm6Tr } from './mm6.tr'
export const mm6En: Record<keyof typeof mm6Tr, string> = {
  'mm6.conflict.topic': 'Conflicting preferences on "{topic}": {sides}{winner}',
  'mm6.conflict.topicWinner': ' — takes precedence: {value} ({source})',
  'mm6.conflict.explicit': '{count} different entries on "{topic}"{winner}',
  'mm6.conflict.explicitWinner': '; most reliable: {source}{id}',
  'mm6.conflict.negation': 'Contradictory statements: "{a}" ({sa}) ↔ "{b}" ({sb})',
  'mm6.stale.missingFile': 'Referenced path no longer exists: {ref}',
  'mm6.stale.missingScript': 'No "{script}" script in package.json',
  'mm6.stale.oldAssumption': 'Assumption unverified for {age} days',
  'mm6.stale.outdated': 'Recorded {age} days ago; needs review'
}
