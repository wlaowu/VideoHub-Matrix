const links =
  /(?:https?:\/\/|\/\/|(?<![a-z\d_.@/\\-])www\.)[^\s<>"'()\[\],;，。；！？、（）【】《》“”‘’]+|(?<![a-z\d_.@/?=&%\\-])(?:[a-z\d-]+\.)*(?:youtube\.com|youtu\.be|youtube-nocookie\.com)[^\s<>"'()\[\],;，。；！？、（）【】《》“”‘’]*/giu;
const youtubeHost = (hostname: string) =>
  ['youtube.com', 'youtu.be', 'youtube-nocookie.com'].some(
    (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
  );

/** Presentation-only cleanup also covers metadata loaded from older cached pages. */
export function cleanResourceDescription(value: string) {
  return value.replace(links, (match) => {
    const candidate = match.replace(/[.,;!:]+$/u, '');
    try {
      const address = candidate.startsWith('//')
        ? `https:${candidate}`
        : /^https?:\/\//i.test(candidate)
          ? candidate
          : `https://${candidate}`;
      return youtubeHost(new URL(address).hostname) ? match.slice(candidate.length) : match;
    } catch {
      return match;
    }
  });
}
