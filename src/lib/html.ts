import { marked } from "marked";
import { escapeHtml } from "./security";
import type { WorkspaceStats } from "./types";

interface LayoutInput {
  title: string;
  body: string;
  analyticsToken?: string;
  cspNonce: string;
}

export function renderLandingPage(input: {
  stats: WorkspaceStats;
  siteKey: string;
  statusMessage?: string;
  analyticsToken?: string;
  cspNonce: string;
}): string {
  const lastUpdated = new Date(input.stats.updatedAt).toISOString();
  const statusBanner = input.statusMessage
    ? `<div class="notice">${escapeHtml(input.statusMessage)}</div>`
    : "";

  const body = `
    <main>
      <h1>Join Our Slack Community</h1>
      <p>Request an invite with email confirmation and Code of Conduct acceptance.</p>
      ${statusBanner}
      <section class="stats">
        <article>
          <h2>${input.stats.memberCount}</h2>
          <p>Total members</p>
        </article>
        <article>
          <h2>${input.stats.onlineCountEstimate}</h2>
          <p>Online now (approx.)</p>
        </article>
      </section>
      <p class="meta">Last updated: ${escapeHtml(lastUpdated)}${
        input.stats.sourceNote ? ` (${escapeHtml(input.stats.sourceNote)})` : ""
      }</p>
      <form method="post" action="/api/invite-request">
        <label for="email">Email address</label>
        <input id="email" name="email" type="email" required autocomplete="email" />
        <div class="cf-turnstile" data-sitekey="${escapeHtml(input.siteKey)}"></div>
        <button type="submit">Request Invite</button>
      </form>
      <p class="meta">If this was not your request, use the opt-out link in the email to block future invites.</p>
    </main>
  `;

  return renderLayout({
    title: "Slack Community Invite",
    body,
    analyticsToken: input.analyticsToken,
    cspNonce: input.cspNonce,
  });
}

export function renderGenericSuccessPage(input: {
  analyticsToken?: string;
  cspNonce: string;
}): string {
  return renderLayout({
    title: "Check Your Email",
    analyticsToken: input.analyticsToken,
    cspNonce: input.cspNonce,
    body: `
      <main>
        <h1>Check your email</h1>
        <p>If eligible, we sent a message with next steps.</p>
        <p>For privacy, we always show this message whether or not an invitation can proceed.</p>
        <a href="/">Back to home</a>
      </main>
    `,
  });
}

export function renderConsentPage(input: {
  token: string;
  cocVersion: string;
  cocMarkdown: string;
  analyticsToken?: string;
  cspNonce: string;
}): string {
  const cocHtml = marked.parse(input.cocMarkdown) as string;
  return renderLayout({
    title: "Confirm Code of Conduct",
    analyticsToken: input.analyticsToken,
    cspNonce: input.cspNonce,
    body: `
      <main>
        <h1>One more step</h1>
        <p>Read and accept the Code of Conduct to continue.</p>
        <article class="coc">${cocHtml}</article>
        <form method="post" action="/api/consent">
          <input type="hidden" name="token" value="${escapeHtml(input.token)}" />
          <input type="hidden" name="coc_version" value="${escapeHtml(input.cocVersion)}" />
          <label class="consent">
            <input type="checkbox" name="accepted" value="true" required />
            I agree to follow the Code of Conduct.
          </label>
          <button type="submit">Continue to Slack Invite</button>
        </form>
      </main>
    `,
  });
}

export function renderConfirmActionPage(input: {
  token: string;
  analyticsToken?: string;
  cspNonce: string;
}): string {
  return renderLayout({
    title: "Confirm Email Link",
    analyticsToken: input.analyticsToken,
    cspNonce: input.cspNonce,
    body: `
      <main>
        <h1>Confirm your request</h1>
        <p>Select continue to verify this link and proceed to Code of Conduct acceptance.</p>
        <form method="post" action="/confirm">
          <input type="hidden" name="token" value="${escapeHtml(input.token)}" />
          <button type="submit">Continue</button>
        </form>
      </main>
    `,
  });
}

export function renderOptOutConfirmPage(input: {
  token: string;
  analyticsToken?: string;
  cspNonce: string;
}): string {
  return renderLayout({
    title: "Confirm Opt-out",
    analyticsToken: input.analyticsToken,
    cspNonce: input.cspNonce,
    body: `
      <main>
        <h1>Confirm opt-out</h1>
        <p>Select opt-out to stop future invite emails to this address.</p>
        <form method="post" action="/optout">
          <input type="hidden" name="token" value="${escapeHtml(input.token)}" />
          <button type="submit">Confirm Opt-out</button>
        </form>
      </main>
    `,
  });
}

export function renderOptOutSuccessPage(input: {
  analyticsToken?: string;
  cspNonce: string;
}): string {
  return renderLayout({
    title: "Opt-out confirmed",
    analyticsToken: input.analyticsToken,
    cspNonce: input.cspNonce,
    body: `
      <main>
        <h1>Opt-out confirmed</h1>
        <p>We will not send future invite emails to this address unless an administrator removes the suppression.</p>
        <a href="/">Back to home</a>
      </main>
    `,
  });
}

export function renderInvalidTokenPage(input: {
  analyticsToken?: string;
  cspNonce: string;
}): string {
  return renderLayout({
    title: "Invalid or expired link",
    analyticsToken: input.analyticsToken,
    cspNonce: input.cspNonce,
    body: `
      <main>
        <h1>Invalid or expired link</h1>
        <p>This link is no longer valid. Please submit a new invite request.</p>
        <a href="/">Back to home</a>
      </main>
    `,
  });
}

export function renderServerErrorPage(input: {
  analyticsToken?: string;
  cspNonce: string;
}): string {
  return renderLayout({
    title: "Temporary error",
    analyticsToken: input.analyticsToken,
    cspNonce: input.cspNonce,
    body: `
      <main>
        <h1>Temporary error</h1>
        <p>Something went wrong. Please retry in a few minutes.</p>
        <a href="/">Back to home</a>
      </main>
    `,
  });
}

function renderLayout(input: LayoutInput): string {
  const analyticsSnippet = input.analyticsToken
    ? `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token":"${escapeHtml(
        input.analyticsToken,
      )}","spa":false}'></script>`
    : "";

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(input.title)}</title>
    <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
    ${analyticsSnippet}
    <style nonce="${escapeHtml(input.cspNonce)}">
      :root {
        color-scheme: light;
        --bg: #f6f8fa;
        --card: #ffffff;
        --ink: #182026;
        --muted: #5f6b76;
        --accent: #0f766e;
        --accent-hover: #0b5e58;
        --border: #d7dde3;
      }
      body { margin: 0; background: radial-gradient(circle at top left, #e5f5f3, var(--bg) 48%); color: var(--ink); font-family: "IBM Plex Sans", "Avenir Next", sans-serif; }
      main { max-width: 760px; margin: 2.5rem auto; background: var(--card); padding: 2rem; border-radius: 14px; border: 1px solid var(--border); box-shadow: 0 18px 44px rgba(7, 19, 31, 0.08); }
      h1 { margin-top: 0; font-size: 2rem; }
      p { line-height: 1.45; }
      .meta { color: var(--muted); font-size: 0.95rem; }
      .stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; margin: 1.5rem 0; }
      .stats article { border: 1px solid var(--border); border-radius: 12px; padding: 1rem; background: #f9fbfc; }
      .stats h2 { margin: 0; font-size: 1.8rem; color: var(--accent); }
      form { display: grid; gap: 0.75rem; margin-top: 1rem; }
      label { font-weight: 600; }
      input[type="email"] { padding: 0.7rem; border-radius: 8px; border: 1px solid var(--border); font-size: 1rem; }
      button { padding: 0.75rem 1rem; border: 0; border-radius: 8px; background: var(--accent); color: #fff; font-weight: 700; cursor: pointer; }
      button:hover { background: var(--accent-hover); }
      .notice { background: #e0f2fe; border: 1px solid #7dd3fc; color: #0c4a6e; padding: 0.75rem; border-radius: 8px; }
      .coc { border: 1px solid var(--border); padding: 1rem; border-radius: 12px; margin: 1rem 0; max-height: 340px; overflow: auto; }
      .consent { display: flex; gap: 0.6rem; align-items: center; font-weight: 500; }
      @media (max-width: 640px) {
        main { margin: 1rem; padding: 1rem; }
        .stats { grid-template-columns: 1fr; }
      }
    </style>
  </head>
  <body>
    ${input.body}
  </body>
</html>`;
}
