export async function latestMessage(email: string, subject: string) {
  const base = process.env.INBOX_URL ?? "http://127.0.0.1:1080";
  const deadline = Date.now() + 5000;
  while (true) {
    const messages: {
      id: string;
      subject: string;
      to: { address: string }[];
      time: string;
    }[] = await (await fetch(`${base}/email`)).json();
    const match = messages
      .toReversed()
      .filter(
        (m) =>
          m.to.some((t) => t.address === email) && m.subject.includes(subject),
      )
      .sort(
        (a, b) => new Date(b.time).getTime() - new Date(a.time).getTime(),
      )[0];
    if (!match) {
      if (Date.now() >= deadline)
        throw new Error(`No ${subject} message for ${email} in local inbox`);
      await new Promise((resolve) => setTimeout(resolve, 50));
      continue;
    }
    return (await (await fetch(`${base}/email/${match.id}`)).json()) as {
      text: string;
    };
  }
}
export async function invitationToken(email: string) {
  const message = await latestMessage(email, "You're invited to TheFinch Admin");
  const token = message.text.match(/\/accept-invite\?token=([a-f0-9]{64})/)?.[1];
  if (!token) throw new Error("Invitation token missing from email");
  return token;
}
