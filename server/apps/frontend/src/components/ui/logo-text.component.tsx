export const LogoTextComponent = ({ dark = false }: { dark?: boolean }) => (
  <img
    src={dark ? '/icons/videohub-wordmark-dark.svg' : '/logo-text.svg'}
    className="block h-auto max-w-full"
    width={192}
    height={19}
    alt="VideoHub Matrix"
  />
);
