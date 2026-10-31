// The tutor chat inside the sidebar webview. Plain DOM: the extension sends the conversation, this
// draws it (Markdown, tool rows, OK cards) and sends back what the user does. The pieces are in ./chat.
import "./webview.css";

import { send } from "./chat/page";
// events.ts and the modules it imports register the page's event listeners as they load, so the page
// is fully wired up before "ready" asks the extension to send the state.
import "./chat/events";

send({ type: "ready" });
