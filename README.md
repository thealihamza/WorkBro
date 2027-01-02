# WorkBro

A Windows browser with many workspaces in one window. Each workspace has its own tabs, logins, history and cache, and you decide what AI agents may see and do in each one.

## Install
Download `WorkBro-Setup-x.y.z.exe` from [Releases](../../releases/latest) and open it. Nothing else is needed.

The installer isn't code-signed yet, so Windows may say it "protected your PC". Choose **More info**, then **Run anyway**, only if you downloaded it from this repo.

## Updates
WorkBro looks for a new release when it starts and every six hours, and shows **Update now** in the sidebar. You can also use **⋯ > Check for updates**. Nothing is downloaded or installed until you press the button. This needs the releases to stay public. Restart Claude after an update if it was connected.

## Use DeepSeek or OpenAI inside WorkBro

1. Press **Assistant** at the top right (Ctrl+Shift+L).
2. Choose DeepSeek, OpenAI, or another OpenAI-compatible service, paste your own API key and press **Connect**. The service charges your API account for what you use. That is separate from a ChatGPT or DeepSeek chat account.
3. Ask about the page, or tell it what to do. Below the chat you choose the model and what it may do in the current workspace. It starts with access only to the workspace you were in when you connected.

Sending, posting, paying and similar actions wait for your OK. It can't type passwords, card numbers or codes. **Your key** is encrypted for your Windows account. **Page text** that the assistant reads is sent to the service you chose, so set a workspace to "No access" if its pages should stay private. Chats are kept in memory only and are gone when you close WorkBro. You can also select text on a page, right-click it and choose **Ask the assistant about this**.

## See what an agent is doing

While an agent uses the tab on your screen, the WorkBro window glows at the edges. On the page, a pointer with the agent's name moves to what it is about to use, rings it, and shows each click, typing, scrolling and reading. Before an action that needs your OK, it points at the button first. You can turn off the pointer in Settings; the border always shows. This works for the built-in assistant, Claude and any other connected agent.

## Connect Claude
**In the browser, without the desktop app**
1. Open **Agents** and press **Open Claude**. Sign in to your Claude account in the panel on the right.
2. Press **Turn on the web connection** and copy the link.
3. In Claude, go to Customize > Connectors, add a custom connector named WorkBro and paste the link. If it asks about sign-in, choose No sign-in.
4. Back in **Agents**, choose what "Claude on the web" may use. It starts with no access.

Claude's website connects from Anthropic's servers, so it needs a link that works over the internet. WorkBro makes one with Cloudflare's free quick tunnels, which have no uptime guarantee. Anyone with the link gets the access you gave that agent, so treat it like a password. It changes every time you turn the connection on, and stops when you turn it off or close WorkBro.

**With the Claude desktop app or another agent on this computer**
Open the second section in **Agents**, add an agent, and paste the settings into Claude: Settings > Developer > Edit Config. Restart Claude afterwards. If the file already has an `mcpServers` section, add only the `workbro` part.

## Access levels
| Level | Meaning |
|---|---|
| No access | The agent can't see that it exists |
| Read only | Can read pages and history |
| Ask me before each action | Every click, typed text and page load waits for you |
| Can act | Acts freely, but asks before sensitive steps |

Set these for the whole environment, a workspace or one tab. The most specific choice wins.

Sensitive steps are recognised from English button labels (send, post, pay, delete and so on) and form submits. That is a safety net, not a guarantee, so use "Ask me before each action" for important accounts. Agents can't type into fields that a page marks as password, card or one-time code.

Ask an agent to open or show something and it brings that tab to the front of your screen, switching workspace if needed. You can turn this off in Settings. Agents can list, open and close tabs, read pages, take screenshots, scroll, click and type. They can't see saved passwords or open extension pages.

## Workspaces
Right-click a workspace button to change its name, icon or colour. The icon can be an outline icon that follows the theme, or a logo from a PNG, JPG or ICO file. When the sidebar is hidden, a slim strip still shows every open tab by its icon; right-click a tab for more options.

## Browser features
Open the **⋯** menu for bookmarks, history, downloads, extensions, passwords, print, screenshot, find on page and settings. Bookmarks, history, passwords and logins belong to one workspace; an extension can be switched on for the workspaces you choose.

**Bookmarks bar:** press the star to add a page. Drag to reorder or to drop into a folder, right-click to edit or delete, and press Ctrl+Shift+B to show or hide the bar. Each workspace has its own.

**Moving from Edge, Chrome or Brave:** choose **⋯ > More tools > Import from another browser**. Bookmarks and history come straight from each browser profile into the workspace you choose. Passwords need a CSV file exported from that browser. Delete the CSV afterwards, because anyone can read it.

**Extensions:** open one in the Chrome Web Store and press **Add to WorkBro** at the bottom right of the page. WorkBro checks its signature before installing. Electron supports only part of Chrome's extension system, so some won't work, including any that need a side panel or browser control, such as Claude in Chrome. Extensions don't update themselves: remove and add one again to update it.

**Passwords** are encrypted with Windows' own protection for your Windows account.

## Memory and speed
Tabs you haven't used for 30 minutes go to sleep and give their memory back. They keep their place and back button, and load again when you open them. Tabs playing sound, in a call, used by an agent or holding unsaved typing stay awake, and so does WhatsApp. Right-click a tab to keep it awake or put it to sleep, and choose the time in Settings. **⋯ > More tools > Performance** shows what each tab uses. When the PC runs low on memory, tabs sleep sooner.

Animations follow the Windows animation setting and can be switched off in Settings.

## Shortcuts
Ctrl+T new tab, Ctrl+W close, Ctrl+N new workspace, Ctrl+L address, Ctrl+B sidebar, Ctrl+1 to 9 workspaces, Ctrl+Tab next tab, Ctrl+D bookmark, Ctrl+F find, Ctrl+J downloads, Ctrl+H history, Ctrl+Shift+B bookmarks bar, Ctrl+Shift+L assistant panel, Shift+Esc performance, F12 page tools

## Not included yet
Setting WorkBro as the Windows default browser, private windows, split screen, translate, sync. Google may refuse sign-in, because it blocks apps built on Electron.

## Development
`npm ci`, then `npm start` or `npm test`.

Every push to `main` builds and tests the installer on Windows. To publish a new release, raise `version` in `package.json` and push.

Outline icons are from [Lucide](https://lucide.dev) (ISC License).
