"use client";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { plainQuery } from "./queries.ts";

/** A client page under the gate, with a query that the request streams with the gate's segment. */
export default function GatedClient(): ReactNode {
	const { data } = useQuery(plainQuery);
	return <h1 id="gated-client">Client {data == null ? "pending" : "loaded"}</h1>;
}
