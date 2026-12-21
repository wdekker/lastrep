interface LastRepLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
}

const SIZE_CLASS = {
  sm: 'h-7 w-7 rounded-lg',
  md: 'h-10 w-10 rounded-xl',
  lg: 'h-12 w-12 rounded-2xl',
};

export function LastRepLogo({
  size = 'md',
  showWordmark = false,
}: LastRepLogoProps) {
  return (
    <div className="inline-flex items-center gap-2.5">
      <img
        src={`${import.meta.env.BASE_URL}icons/icon-192.png`}
        alt="LastRep logo"
        className={`${SIZE_CLASS[size]} shrink-0 border border-border/60 object-cover shadow-sm`}
      />
      {showWordmark && (
        <span className="text-lg font-extrabold tracking-tight text-fg">
          Last<span className="text-accent">Rep</span>
        </span>
      )}
    </div>
  );
}
