# WorkBro

A Windows browser with many workspaces in one window. Each workspace has its own tabs, logins, history and cache, and you decide what AI agents may see and do in each one.

## Install
Download `WorkBro-Setup-x.y.z.exe` from [Releases](../../releases/latest) and open it. Nothing else is needed.

The installer isn't code-signed yet, so Windows may say it "protected your PC". Choose **More info**, then **Run anyway**, only if you downloaded it from this repo.

## Updates
WorkBro looks for a new release when it starts and every six hours, and shows **Update now** in the sidebar. You can also use **⋯ > Check for updates**. Nothing is downloaded or installed until you press the button. This needs the releases to be public: while this repo is private, the app can't download them. Restart Claude after an update if it was connected.

## Connect Claude
1. Open **Agents**, type a name and press **Add agent**. Copy the settings it shows.
2. Claude desktop app: Settings > Developer > Edit Config, paste them, and restart Claude. If the file already has an `mcpServers` section, add only the `workbro` part.
3. Back in **Agents**, choose what it may use. New agents have no access.

Keep WorkBro open while an agent uses it. The key works like a password.

## Access levels
| Level | Meaning |
|---|---|
| No access | The agent can't see that it exists |
| Read only | Can read pages and history |
| Ask me before each action | Every click, typed text and page load waits for you |
| Can act | Acts freely, but asks before sensitive steps |

Set these for the whole environment, a workspace or one tab. The most specific choice wins.

Sensitive steps are recognised from English button labels (send, post, pay, delete and so on) and form submits. That is a safety net, not a guarantee, so use "Ask me before each action" for important accounts. Agents can't type into fields that a page marks as password, card or one-time code.

Agents can list, open and close tabs, read pages, take screenshots, scroll, click and type. They can't see saved passwords or open extension pages.

## Workspaces
Right-click a workspace button to change its name, icon or colour. The icon can be an emoji, or a logo from a PNG, JPG or ICO file. When the sidebar is hidden, a slim strip still shows every open tab by its icon; right-click a tab for more options.

## Browser features
Open the **⋯** menu for bookmarks, history, downloads, extensions, passwords, print, screenshot, find on page and settings. Bookmarks, history, passwords and logins belong to one workspace; an extension can be switched on for the workspaces you choose.

**Moving from Edge, Chrome or Brave:** choose **⋯ > More tools > Import from another browser**. Bookmarks and history come straight from each browser profile into the workspace you choose. Passwords need a CSV file exported from that browser. Delete the CSV afterwards, because anyone can read it.

**Extensions:** open one in the Chrome Web Store and press **Add to WorkBro** at the bottom right of the page. WorkBro checks its signature before installing. Electron supports only part of Chrome's extension system, so some won't work, including any that need a side panel or browser control, such as Claude in Chrome. Extensions don't update themselves: remove and add one again to update it.

**Passwords** are encrypted with Windows' own protection for your Windows account.

## Shortcuts
Ctrl+T new tab, Ctrl+W close, Ctrl+N new workspace, Ctrl+L address, Ctrl+B sidebar, Ctrl+1 to 9 workspaces, Ctrl+Tab next tab, Ctrl+D bookmark, Ctrl+F find, Ctrl+J downloads, Ctrl+H history, F12 page tools

## Not included yet
Setting WorkBro as the Windows default browser, private windows, split screen, translate, sync, ChatGPT on the web. Google may refuse sign-in, because it blocks apps built on Electron.

## Development
`npm ci`, then `npm start` or `npm test`.

Every push to `main` builds and tests the installer on Windows. To publish a new release, raise `version` in `package.json` and push.
