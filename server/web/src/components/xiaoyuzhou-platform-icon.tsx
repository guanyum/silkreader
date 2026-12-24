import { useId } from 'react';

// Xiaoyuzhou's official mark: https://static.xiaoyuzhoufm.com/cosmos/_next/static/media/hero-logo.30e70653.svg
export function XiaoyuzhouPlatformIcon({ className = 'size-3.5' }: { className?: string }) {
  const gradient = useId();
  return <svg viewBox="0 0 72 59.956" fill="none" aria-hidden="true" className={`shrink-0 ${className}`}>
    <defs>
      <linearGradient id={gradient} x1="35.489" y1="4.206" x2="35.489" y2="56.092" gradientUnits="userSpaceOnUse">
        <stop stopColor="#25B4E1" />
        <stop offset="1" stopColor="#98C8CD" />
      </linearGradient>
    </defs>
    <path d="M50.678 10.044c8.725-5.005 15.194-7.21 16.718-5.236M3.713 53.994c-1.48-1.916 2.03-7.349 8.687-14.232" strokeWidth="4.148" stroke="#161517" />
    <ellipse cx="35.489" cy="30.149" rx="26.135" ry="25.943" fill={`url(#${gradient})`} />
    <path d="M67.395 4.808c2.543 3.293-9.65 16.973-27.236 30.555C22.573 48.946 6.255 57.286 3.712 53.993" strokeWidth="4.148" stroke="#161517" />
  </svg>;
}
