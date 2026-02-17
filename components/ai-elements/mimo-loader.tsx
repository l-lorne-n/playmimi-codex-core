"use client";

import { cn } from "@/lib/utils";
import Image from "next/image";
import { useMemo, type HTMLAttributes } from "react";
import { Shimmer } from "./shimmer";

const MIMO_IMAGES = [
  "/mimos/mimo_design.png",
  "/mimos/mimo_logic.png",
  "/mimos/mimo_art.png",
] as const;

export type MimoLoaderProps = HTMLAttributes<HTMLDivElement> & {
  label?: string;
};

export const MimoLoader = ({ className, label, ...props }: MimoLoaderProps) => {
  const src = useMemo(
    () => MIMO_IMAGES[Math.floor(Math.random() * MIMO_IMAGES.length)],
    []
  );

  return (
    <div
      className={cn("flex flex-col items-center justify-center gap-2", className)}
      {...props}
    >
      <div
        className="relative w-16 h-12 origin-bottom"
        style={{ animation: "mimo-working 1.2s ease-in-out infinite" }}
      >
        <Image src={src} alt="Loading" fill className="object-contain" />
      </div>
      {label && (
        <Shimmer className="text-xs text-muted-foreground" duration={2}>
          {label}
        </Shimmer>
      )}
    </div>
  );
};
