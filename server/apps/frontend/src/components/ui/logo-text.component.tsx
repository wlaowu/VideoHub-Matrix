export const LogoTextComponent = () => {
  return (
    <div
      className="inline-flex h-[33px] items-center gap-[8px] whitespace-nowrap"
      aria-label="VideoHub Matrix"
    >
      <img src="/icons/videohub.svg" width="30" height="30" alt="" />
      <span className="text-[18px] font-semibold leading-none tracking-[-0.4px]">
        <span>VideoHub</span>
        <span className="text-[#3B82F6]"> Matrix</span>
      </span>
    </div>
  );
};
