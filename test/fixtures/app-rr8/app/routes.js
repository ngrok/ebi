import { layout, route } from "@react-router/dev/routes";

export default [
	layout("routes/shell.jsx", [
		route("endpoints", "routes/endpoints.jsx"),
		route("endpoints/:endpointId", "routes/endpoint.jsx"),
		route("usage", "routes/usage.jsx"),
		route("api/*", "routes/api.js"),
	]),
];
