import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors focus:outline-none focus:ring-1 focus:ring-ring",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-[#1e3a42] text-white",
        secondary:
          "border-[#dce8eb] bg-[#f4f8f9] text-slate-700",
        destructive:
          "border-[#dce8eb] bg-[#f4f8f9] text-slate-800",
        outline: "border-[#dce8eb] bg-white text-slate-700",
        emerald:
          "border-[#dce8eb] bg-[#f4f8f9] text-slate-800",
        critical:
          "border-[#dce8eb] bg-[#f4f8f9] text-slate-800",
        warning:
          "border-[#dce8eb] bg-[#f4f8f9] text-slate-700",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };

