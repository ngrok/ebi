import { createServerFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";

import { serve } from "../../app/app/data.ts";

export const getEndpoints = createServerFn().handler(async () => serve("/api/endpoints"));

export const getEndpoint = createServerFn()
	.validator((id) => String(id))
	.handler(async ({ data }) => serve(`/api/endpoints/${data}`));

export const getAgent = createServerFn().handler(async () => getRequestHeader("user-agent") ?? "");
