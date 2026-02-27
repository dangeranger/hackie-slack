import { EmailMessage } from "cloudflare:email";
import { createMimeMessage } from "mimetext";
import { escapeHtml } from "./security";

export async function sendConfirmationEmail(
  sender: SendEmail,
  input: {
    from: string;
    to: string;
    continueUrl: string;
    optOutUrl: string;
    appBaseUrl: string;
  },
): Promise<void> {
  const textBody = [
    "You requested access to our Slack community.",
    "",
    `Continue signup: ${input.continueUrl}`,
    `This was not me (opt out permanently): ${input.optOutUrl}`,
    "",
    "No Slack invite is issued until you accept the Code of Conduct.",
    "These links expire in 24 hours.",
  ].join("\n");

  const safeContinue = escapeHtml(input.continueUrl);
  const safeOptOut = escapeHtml(input.optOutUrl);
  const safeAppBaseUrl = escapeHtml(input.appBaseUrl);

  const htmlBody = `
    <p>You requested access to our Slack community.</p>
    <p><a href="${safeContinue}">Continue signup</a></p>
    <p><a href="${safeOptOut}">This wasn't me (opt out permanently)</a></p>
    <p>No Slack invite is issued until you accept the Code of Conduct.</p>
    <p>These links expire in 24 hours.</p>
    <p>If links are blocked, copy and paste this URL: ${safeAppBaseUrl}</p>
  `;

  const message = createMimeMessage();
  message.setSender({ addr: input.from });
  message.setRecipient(input.to);
  message.setSubject("Confirm your Slack community signup");
  message.addMessage({
    contentType: "text/plain",
    data: textBody,
  });
  message.addMessage({
    contentType: "text/html",
    data: htmlBody,
  });

  await sender.send(new EmailMessage(input.from, input.to, message.asRaw()));
}
