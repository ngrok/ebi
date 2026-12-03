"use client";

import { Button } from "@ngrok/mantle/button";
import { useTheme } from "@ngrok/mantle/theme";
import { Tooltip } from "@ngrok/mantle/tooltip";
import type { ReactNode } from "react";

/**
 * A client island under the server layout's providers: the tooltip reads `TooltipProvider`, and
 * the theme buttons read `ThemeProvider`.
 */
export function ThemeIsland(): ReactNode {
	const [theme, setTheme] = useTheme();
	return (
		<section className="flex items-center gap-2">
			<Tooltip.Root>
				<Tooltip.Trigger asChild>
					<Button type="button" id="tooltip-trigger" appearance="outlined" intent="neutral">
						Hover me
					</Button>
				</Tooltip.Trigger>
				<Tooltip.Content id="tooltip-content">The theme is {theme}</Tooltip.Content>
			</Tooltip.Root>
			<Button
				type="button"
				id="theme-light"
				appearance="outlined"
				intent="neutral"
				onClick={() => {
					setTheme("light");
				}}
			>
				Light
			</Button>
			<Button
				type="button"
				id="theme-dark"
				appearance="outlined"
				intent="neutral"
				onClick={() => {
					setTheme("dark");
				}}
			>
				Dark
			</Button>
			<output id="theme">{theme}</output>
		</section>
	);
}
