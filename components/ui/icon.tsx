import {
  experimental_Icon,
  type ExperimentalIconProps,
} from "@get-bb/plugin-sdk/app";
import type { ReactNode } from "react";

export type IconName = string;
export type IconProps = ExperimentalIconProps;

/** Glyphs bb has no icon for (it would draw Zap instead), copied from Hugeicons. */
const LOCAL_GLYPHS: Readonly<Record<string, ReactNode>> = {
  Image: (
    <>
      <circle cx="7.5" cy="7.5" r="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2.5 12C2.5 7.52166 2.5 5.28249 3.89124 3.89124C5.28249 2.5 7.52166 2.5 12 2.5C16.4783 2.5 18.7175 2.5 20.1088 3.89124C21.5 5.28249 21.5 7.52166 21.5 12C21.5 16.4783 21.5 18.7175 20.1088 20.1088C18.7175 21.5 16.4783 21.5 12 21.5C7.52166 21.5 5.28249 21.5 3.89124 20.1088C2.5 18.7175 2.5 16.4783 2.5 12Z" />
      <path d="M5 21C9.37246 15.775 14.2741 8.88406 21.4975 13.5424" />
    </>
  ),
  ImageOff: (
    <>
      <path d="M12.8984 13C10.0813 14.8881 8.10749 18.0404 5.89844 21" strokeLinecap="round" />
      <path d="M3.776 3.5C2.5 4.93424 2.5 7.23263 2.5 11.7454C2.5 16.3438 2.5 18.6429 3.85001 20.0715C5.20003 21.5 7.37284 21.5 11.7185 21.5C15.972 21.5 18.1439 21.3279 19.5 19.9883" />
      <path d="M16.5 12.0144C18.0399 11.9084 19.6963 12.3315 21.497 13.6201M21.497 13.6201C21.5 13.1151 21.5 12.5761 21.5 12C21.5 7.52166 21.5 5.28249 20.1088 3.89124C18.7175 2.5 16.4783 2.5 12 2.5C9.59086 2.5 7.82972 2.5 6.5 2.71659M21.497 13.6201C21.4876 15.2267 21.4482 16.4882 21.2834 17.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M2 2L22 22" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
};

const HostIcon = experimental_Icon;

export function Icon({ name, fallback, ...props }: IconProps) {
  const glyph = LOCAL_GLYPHS[name];
  if (glyph === undefined) return <HostIcon name={name} fallback={fallback} {...props} />;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={24}
      height={24}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      data-icon={name}
      data-icon-root=""
      {...props}
    >
      {glyph}
    </svg>
  );
}
