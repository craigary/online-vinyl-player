import { Button as GlisseButton } from 'glisse'
import type { ComponentPropsWithoutRef, ReactNode } from 'react'

import { SnowCap } from '#/components/SeasonalSnow'
import type { ResolvedColorScheme } from '#/lib/colorScheme'

type GlisseButtonProps = ComponentPropsWithoutRef<typeof GlisseButton>

export interface LiquidGlassButtonProps extends Omit<GlisseButtonProps, 'icon'> {
  /** Positioning and responsive visibility classes applied to the outer wrapper (avoids Tailwind v4 @layer conflicts with Glisse's unlayered rules). */
  containerClassName?: string
  icon?: ReactNode
  /** Surface appearance behind the button so Glisse selects matching light/dark glass tokens. */
  theme: ResolvedColorScheme
}

export function LiquidGlassButton({
  children,
  className,
  containerClassName,
  icon,
  size = 'md',
  theme,
  ...props
}: LiquidGlassButtonProps) {
  const isIconOnly = icon != null && children == null
  // Wrap icon in a span for `md` (32px) icon buttons so Glisse's unlayered
  // `.lg-button > svg { width: 20px; height: 20px }` does not oversize 16px icons.
  const renderedIcon =
    icon != null && size === 'md' ? (
      <span className="flex h-4 w-4 items-center justify-center">{icon}</span>
    ) : (
      icon
    )

  const baseClassName = isIconOnly
    ? 'inline-flex h-8 w-8 items-center justify-center rounded-full border-0 bg-transparent p-0'
    : 'inline-flex items-center justify-center rounded-full border-0 bg-transparent whitespace-nowrap'

  return (
    <div className={containerClassName} data-theme={theme}>
      <div className="relative inline-flex">
        <SnowCap variant={isIconOnly ? 'icon' : 'pill'} />
        <GlisseButton
          className={className ? `${baseClassName} ${className}` : baseClassName}
          icon={renderedIcon}
          size={size}
          {...props}
        >
          {children}
        </GlisseButton>
      </div>
    </div>
  )
}
