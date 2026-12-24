import { COMMAND_TOOLS } from './tools/CommandTools';
import { EDIT_TOOLS } from './tools/EditTools';
import { OPEN_TOOLS } from './tools/OpenTools';
import { READ_TOOLS } from './tools/ReadTools';
import { BOARD_TOOLS } from './tools/BoardTools';
import { REMINDER_TOOLS } from './tools/ReminderTools';
import { RECORDING_TOOLS } from './tools/RecordingTools';
import { RECORDING_MACRO_TOOLS } from './tools/RecordingMacroTools';
import { LOCAL_APP_TOOLS } from './tools/LocalAppTools';
import { FLOW_TOOLS } from './tools/FlowTools';
import { PAGE_TOOLS } from './tools/PageTools';
import { BROWSER_CONTROL_TOOLS } from './tools/BrowserControlTools';
import { SESSION_TOOLS } from './tools/SessionTools';
import { RESOURCE_TOOLS } from './tools/ResourceTools';
import { TAB_TOOLS } from './tools/TabTools';
import { TAB_LIST_TOOLS } from './tools/TabListTools';
import { type McpTool } from './ToolTypes';

export type { IdeBridge, McpTool, ToolContext } from './ToolTypes';

export const IDE_MCP_TOOLS: ReadonlyArray<McpTool> = [
  ...OPEN_TOOLS,
  ...READ_TOOLS,
  ...EDIT_TOOLS,
  ...COMMAND_TOOLS,
  ...RESOURCE_TOOLS,
  ...TAB_TOOLS,
  ...TAB_LIST_TOOLS,
  ...RECORDING_TOOLS,
  ...RECORDING_MACRO_TOOLS,
  ...LOCAL_APP_TOOLS,
  ...FLOW_TOOLS,
  ...SESSION_TOOLS,
  ...PAGE_TOOLS,
  ...BROWSER_CONTROL_TOOLS,
  ...BOARD_TOOLS,
  ...REMINDER_TOOLS
];
