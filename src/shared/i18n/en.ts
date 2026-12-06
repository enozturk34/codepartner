// English dictionary. Must contain exactly the same keys as tr.ts (enforced by the type below).
import type { MessageKey, trBase } from './tr'
import { agentsEn } from './parts/agents.en'
import { chat1En } from './parts/chat1.en'
import { chat2En } from './parts/chat2.en'
import { set1En } from './parts/set1.en'
import { set2En } from './parts/set2.en'
import { shellEn } from './parts/shell.en'
import { miscEn } from './parts/misc.en'
import { lblEn } from './parts/lbl.en'
import { mainmsgEn } from './parts/mainmsg.en'
import { mm1En } from './parts/mm1.en'
import { mm2En } from './parts/mm2.en'
import { mm3En } from './parts/mm3.en'
import { mm4En } from './parts/mm4.en'
import { mm5En } from './parts/mm5.en'
import { mm6En } from './parts/mm6.en'

const base: Record<keyof typeof trBase, string> = {
  // ---- Common ----
  'common.save': 'Save',
  'common.refresh': 'Refresh',
  'common.default': 'Default',
  'common.secondsShort': 'sec',
  'common.auto': 'Automatic',
  'common.off': 'Off',
  'common.unlimited': 'Unlimited',
  'common.remove': 'Remove',
  'common.newChat': 'New chat',
  'common.openProject': 'Open project folder',
  'common.disabled': 'Disabled',

  // ---- Settings: navigation ----
  'nav.general': 'General',
  'nav.appearance': 'Appearance',
  'nav.providers': 'LLM providers',
  'nav.models': 'Local models',
  'nav.claude': 'Claude Agent',
  'nav.openrouter': 'OpenRouter',
  'nav.agent': 'Agent settings',
  'nav.permissions': 'Permissions',
  'nav.project': 'Project settings',
  'nav.mcp': 'MCP',
  'nav.skills': 'Skills and commands',
  'nav.memory': 'Memory',
  'nav.projectMemory': 'Project memory',
  'nav.terminal': 'Terminal',
  'nav.orchestrator': 'Central Orchestrator',
  'nav.routing': 'Specialist model selection',
  'nav.router': 'Model router',
  'nav.voice': 'Voice (Turkish)',
  'nav.image': 'Image generation',
  'nav.video': 'Video generation',
  'nav.computer': 'Computer control',
  'nav.creative': 'Creative Studio',
  'nav.resources': 'Resource management',
  'nav.caching': 'Cache',
  'nav.notifications': 'Notifications',
  'nav.shortcuts': 'Shortcuts',
  'nav.setup': 'Setup',
  'nav.updates': 'Updates',
  'settings.backToChat': 'Back to chat',
  'settings.nav.phaseTitle': 'This section will be added in Phase {phase}',
  'settings.nav.phase': 'Phase {phase}',

  // ---- Settings: General ----
  'settings.general.desc': 'Application information and data location.',
  'settings.general.userData': 'Application data',
  'settings.general.openFolder': 'Open folder',
  'settings.general.encryption': 'Secret key encryption',
  'settings.general.encryptionDesc': 'API keys are encrypted with Windows DPAPI (Electron safeStorage).',
  'settings.general.available': 'Available',
  'settings.general.unavailable': 'Unavailable',
  'settings.general.version': 'Version',
  'settings.general.developer': 'Developer',
  'settings.language.label': 'Interface language',
  'settings.language.desc': 'Technical output (logs, error details) is shown in its original language.',
  'settings.explorer.added': 'Added "Open with CodePartner" to the Explorer menu.',
  'settings.explorer.removed': 'Removed from the Explorer menu.',
  'settings.explorer.label': 'Explorer right-click menu: "Open with CodePartner"',
  'settings.explorer.staleDesc': 'The registered menu points to a different installation (the app was moved or is another version). You can link it to this installation by turning it off and on again.',
  'settings.explorer.desc': 'Right-clicking a folder or the empty area inside a folder starts a new chat in that folder. Added only for this Windows user; no administrator permission is needed. On Windows 11 it appears under "Show more options".',

  // ---- Settings: Notifications ----
  'settings.notifications.desc': 'For long-running tasks, CodePartner notifies you with a Windows notification while it is in the background. Clicking the notification opens the related chat.',
  'settings.notifications.enabled': 'Desktop notifications',
  'settings.notifications.enabledDesc': 'Turns all of them on or off.',
  'settings.notifications.completed': 'Completed tasks',
  'settings.notifications.completedDesc': 'When the agent finishes a task or the task ends with an error.',
  'settings.notifications.approval': 'Approval requests',
  'settings.notifications.approvalDesc': 'When the agent is waiting for your approval of a command or file operation.',
  'settings.notifications.question': 'Agent questions',
  'settings.notifications.questionDesc': 'When the agent needs a choice from you to continue.',
  'settings.notifications.onlyUnfocused': 'Only when the window is in the background',
  'settings.notifications.onlyUnfocusedDesc': 'When off, notifications are also shown while you are looking at CodePartner.',
  'settings.notifications.test': 'Test',
  'settings.notifications.testDesc': 'Notifications may not appear if Windows Focus Assist / Do not disturb is on.',
  'settings.notifications.testSent': 'Test notification sent.',
  'settings.notifications.unsupported': 'Desktop notifications are not available on this system.',
  'settings.notifications.testButton': 'Send test notification',

  // ---- Settings: Appearance ----
  'settings.appearance.desc': 'CodePartner currently supports only the dark theme.',
  'settings.appearance.theme': 'Theme',
  'settings.appearance.dark': 'Dark',
  'settings.appearance.fontSize': 'Interface font size',

  // ---- Settings: Providers ----
  'settings.providers.desc': 'Configure the addresses of local model servers. Local models do not send your data outside your computer.',
  'settings.providers.defaultHint': 'Default: {url}',
  'settings.providers.local': 'Local',
  'settings.providers.connected': 'Connected',
  'settings.providers.notRunning': 'Not running',
  'settings.providers.disconnected': 'Not connected',
  'settings.providers.test': 'Test',
  'settings.providers.success': 'Connection successful — {count} chat models found.',
  'settings.providers.notRunningHint': '{error} If you do not use it, you can turn it off with the switch at the top right.',

  // ---- Settings: Local models ----
  'settings.models.cap.yes': 'Yes',
  'settings.models.cap.no': 'No',
  'settings.models.cap.unverified': 'Unverified',
  'settings.models.desc': 'Installed models read from the providers. Capabilities come from the provider API; those that cannot be verified are marked as such.',
  'settings.models.count': '{count} models',
  'settings.models.notConnected': 'not connected',
  'settings.models.disabled': 'disabled',
  'settings.models.none': 'No models installed.',
  'settings.models.providerDisabled': 'Provider is disabled.',
  'settings.models.gemmaHint': 'For Gemma 4 you can download e.g. {model} from the model manager above.',
  'settings.models.context': '{tokens} context',
  'settings.models.contextUnknown': 'context unknown',
  'settings.models.capsLine': 'Tool calling: {tools} · Vision: {vision} · Reasoning: {reasoning}',
  'settings.models.makeDefault': 'Make default',

  // ---- Settings: Agent ----
  'settings.agent.desc': "The agent's tool usage and working limits. Permission modes and rules are in the Permissions section.",
  'settings.agent.tools': 'Use tools',
  'settings.agent.toolsDesc': 'When off, the model only chats; it cannot access file and terminal tools.',
  'settings.agent.toolTimeout': 'Tool timeout',
  'settings.agent.toolTimeoutDesc': 'Upper limit for a single tool call.',
  'settings.agent.cmdTimeout': 'Command timeout',
  'settings.agent.cmdTimeoutDesc': 'Default duration for run_command; if exceeded, the process tree is terminated.',
  'settings.agent.protocol': 'Tool calling protocol',
  'settings.agent.protocolDesc': 'Automatic: uses tool calling if the model supports it, otherwise the verified text protocol.',
  'settings.agent.protocol.native': 'Tool calling',
  'settings.agent.protocol.text': 'Text protocol',
  'settings.agent.subagents': 'Subagents',
  'settings.agent.subagentsDesc': 'The main agent can split large tasks into research, code, test and review subagents. Every tool call of the subagents is subject to the same permission rules.',
  'settings.agent.compact': 'Automatic context compaction',
  'settings.agent.compactDesc': "When the conversation exceeds this ratio of the model's context budget, older turns are summarized by the LLM. When off, old tool outputs are shortened and the oldest turns are dropped.",
  'settings.agent.cloudMax': 'Cloud model output limit',
  'settings.agent.cloudMaxDesc': "The maximum number of tokens cloud (possibly paid) models can produce in a single response. Prevents a stuck model that produces a very long response from causing unexpected charges; if the model's own limit is smaller, that one applies. If a response is cut off at the limit, a warning appears in the chat. Not applied to local or free cloud models; they use the model's own limit.",
  'settings.agent.temperature': 'Temperature',
  'settings.agent.temperatureDesc': 'Lower values produce more consistent code.',

  // ---- Settings: Terminal ----
  'settings.terminal.wslCheckFailed': 'Could not check WSL: {error}',
  'settings.terminal.desc': 'Interactive terminal in the bottom panel (node-pty / ConPTY).',
  'settings.terminal.shell': 'Default shell',
  'settings.terminal.shellDesc': 'New terminal tabs open with this shell.',
  'settings.terminal.fontSize': 'Font size',
  'settings.terminal.env': 'Environment',
  'settings.terminal.envDesc': "Windows: PowerShell/CMD. WSL: both terminal tabs and the agent's commands run in the selected Linux distribution (bash); the project path is automatically converted to /mnt/.... Open terminals are not affected; newly opened ones use the new environment.",
  'settings.terminal.wslChecking': 'Checking WSL…',
  'settings.terminal.wslReady': 'WSL ready ({distro})',
  'settings.terminal.wslMissing': 'WSL not found',
  'settings.terminal.defaultParen': '(default)',

  // ---- Settings: Shortcuts ----
  'settings.shortcuts.desc': 'Customizing shortcuts will be added in future versions.',
  'shortcut.newChat': 'New chat',
  'shortcut.openProject': 'Open project folder',
  'shortcut.terminal': 'Toggle terminal panel',
  'shortcut.settings': 'Settings',
  'shortcut.emergencyStop': 'Emergency stop: stop all agent tasks and computer control (global shortcut)',
  'shortcut.rightPanel': 'Toggle task steps / changes panel',
  'shortcut.saveFile': 'Save the file in the editor',
  'shortcut.send': 'Send message',
  'shortcut.newLine': 'New line',
  'shortcut.stop': 'Stop response generation (when the composer is focused)',

  // ---- Remove project ----
  'removeProject.title': 'Remove project from the list?',
  'removeProject.desc': '"{name}" and the chat history of this project will be removed from CodePartner.{note}',
  'removeProject.noteMissing': ' The folder cannot be found on disk anyway.',
  'removeProject.noteKept': ' Your files on disk will not be deleted.',

  // ---- Welcome ----
  'welcome.title': 'Welcome to CodePartner',
  'welcome.subtitle': 'Start chatting right away or open the project folder you will work on.',
  'welcome.version': 'Version {version}',
  'welcome.noFolderNote': 'In a chat without a folder, files created by the agent are saved to Documents › CodePartner Chats.',
  'welcome.recent': 'Recent projects',
  'welcome.folderMissing': 'Folder not found',
  'welcome.removeAria': 'Remove project {name} from the list',
  'welcome.removeTitle': 'Remove from list',
  'welcome.providers': 'Local model providers',
  'welcome.checking': 'Checking…',

  // ---- Header ----
  'header.cloudGeneric': 'cloud',
  'header.settings': 'Settings',
  'header.agents': 'Agent Management Center',
  'header.performance': 'Model Performance',
  'header.resources': 'GPU and System Resources',
  'header.creative': 'Creative Studio',
  'header.usage': 'Usage and balance',
  'header.setup': 'Setup',
  'header.memory': 'Project Memory',
  'header.awaitingApproval': 'Awaiting approval',
  'header.paused': 'Paused',
  'header.running': 'Running',
  'header.step': 'step {step}/{max}',
  'header.ready': 'Ready',
  'header.toolsOffTitle': 'Tools were turned off in Settings → Agent settings. The model only chats.',
  'header.toolsOff': 'Tools off',
  'header.computerStopTitle': 'The agent is currently working in the browser or on the desktop. Click to stop, or press Ctrl+Shift+Q (also works while CodePartner is in the background).',
  'header.computerStop': 'Computer control running · Stop',
  'header.computerOnTitle': 'Computer control is on: depending on the permission mode, the agent can use the browser and desktop applications. Emergency stop: Ctrl+Shift+Q',
  'header.computerOn': 'Computer control on',
  'header.computerOnShort': 'On',
  'header.computerOffTitle': 'Computer control is off. It can be enabled in Settings → Computer Use.',
  'header.computerOff': 'Computer control off',
  'header.cloudTitle': 'The active model is in the cloud ({name}). The conversation and tool outputs are sent to this provider.',
  'header.cloudNamed': 'Cloud: {name}',
  'header.cloud': 'Cloud',
  'header.terminalTitle': 'Terminal panel (Ctrl+`)',
  'header.rightPanelTitle': 'Task steps, changes and tools panel (Ctrl+B)',
  'header.rightPanel': 'Right panel',
  'header.ctxUsage': 'Estimated context usage: ~{used} / {max} tokens',
  'header.ctxUsageUnknown': "Estimated context usage (the model's context window is unknown)",
  'header.ctxClick': 'click for details, cache and cost',
  'header.ctx': 'Context',
  'header.costTitle': "Estimated total cost of this session (reported by the provider or calculated from the catalog price)",
  'header.compactTitle': 'Summarize conversation: older turns are summarized by the LLM and the context shrinks (the last two turns are kept)',

  // ---- App / error boundary ----
  'error.boundary.title': 'An unexpected interface error occurred',
  'error.boundary.reload': 'Reload',
  'app.editorLoading': 'Loading editor…',

  // ---- Main process: notifications and dialogs ----
  'notify.completed': 'Completed · {title}',
  'notify.taskDone': 'Task completed.',
  'notify.error': 'Error · {title}',
  'notify.approval': 'Your approval is needed · {title}',
  'notify.question': 'The agent is asking a question · {title}',
  'notify.testBody': "Notifications are working. I'll let you know here when a task finishes or when approval or an answer is needed.",
  'dialog.folderOpenFailed.title': 'Could not open folder',
  'dialog.folderOpenFailed.message': 'CodePartner could not open this folder:\n{path}',
  'dialog.dbRecovered.title': 'Database recovered',
  'dialog.dbRecovered.message': 'The database file was corrupted, so a new database was created.',
  'dialog.dbRecovered.detail': 'The old file was moved to:\n{path}',
  'dialog.startFailed': 'CodePartner could not start'
}

export const en: Record<MessageKey, string> = {
  ...base,
  ...agentsEn,
  ...chat1En,
  ...chat2En,
  ...set1En,
  ...set2En,
  ...shellEn,
  ...miscEn,
  ...lblEn,
  ...mainmsgEn,
  ...mm1En,
  ...mm2En,
  ...mm3En,
  ...mm4En,
  ...mm5En,
  ...mm6En
}
