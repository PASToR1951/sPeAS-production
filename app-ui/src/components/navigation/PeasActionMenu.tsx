import { MoreHorizontal } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { Button } from "../ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";

export interface PeasActionMenuItem {
  label: string;
  icon?: ReactNode;
  destructive?: boolean;
  onSelect: (trigger?: HTMLButtonElement) => void;
}

interface PeasActionMenuProps {
  label: string;
  items: PeasActionMenuItem[];
}

export function PeasActionMenu({ label, items }: PeasActionMenuProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} aria-label={label} size="icon" variant="ghost">
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((item) => (
          <DropdownMenuItem
            destructive={item.destructive}
            key={item.label}
            onSelect={() => item.onSelect(trigger.current ?? undefined)}
          >
            {item.icon}
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
