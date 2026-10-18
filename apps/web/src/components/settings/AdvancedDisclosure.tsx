import type { ReactNode } from "react";

import { useI18n } from "../../i18n";
import { cn } from "../../lib/utils";

/**
 * A collapsed "Advanced" section for settings most people never need, such as
 * provider launch paths or token caps. It starts closed on every visit and keeps
 * no state, so nothing about it is saved.
 */
export function AdvancedDisclosure({
  children,
  className,
  summaryClassName,
  onOpenChange,
}: {
  readonly children: ReactNode;
  readonly className?: string;
  /** Lines the "Advanced" label up with the rows around it, such as settings row padding. */
  readonly summaryClassName?: string;
  /** Lets other parts of the page follow the section, such as extra columns shown while open. */
  readonly onOpenChange?: (open: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <details
      className={cn("group", className)}
      data-advanced-disclosure=""
      onToggle={(event) => onOpenChange?.(event.currentTarget.open)}
    >
      <summary
        className={cn(
          "w-fit cursor-pointer rounded-sm py-0.5 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
          summaryClassName,
        )}
      >
        {t("Advanced")}
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}
