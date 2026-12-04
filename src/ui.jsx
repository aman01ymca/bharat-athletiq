import React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva } from "class-variance-authority";
import { Check, Clock3 } from "lucide-react";

const buttonStyles = cva("button", {
  variants: {
    variant: { primary: "button-primary", outline: "button-outline", ghost: "button-ghost" },
    size: { default: "", small: "button-small", icon: "button-icon" },
  },
  defaultVariants: { variant: "primary", size: "default" },
});

// shadcn's Button composition pattern, with local semantic CSS tokens.
export function Button({ asChild, variant, size, className, type, ...props }) {
  const Component = asChild ? Slot : "button";
  return <Component className={buttonStyles({ variant, size, className })} type={asChild ? undefined : type ?? "button"} {...props} />;
}

export function Status({ verified, nameCheck }) {
  const passed = nameCheck?.status === "passed";
  const Icon = verified || passed ? Check : Clock3;
  const label = verified ? "Verified" : passed ? "Name match passed" : nameCheck ? "Not verified" : "Needs review";
  return <span className={verified || passed ? "status verified" : "status review"}>
    <Icon size={12} aria-hidden="true" />{label}
  </span>;
}

export function Logo() {
  return <span className="logo" translate="no">
    <span className="logo-mark" aria-hidden="true"><i /><i /><i /></span>
    <span>Bharat <strong>AthletiQ</strong></span>
  </span>;
}
