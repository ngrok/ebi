// 500 post paths with slugs about as long as the blog's (about 36 characters). Why a fixed seed:
// each build makes the same paths, so the bench compares the same bytes.
const words = [
	"agent",
	"api",
	"cloud",
	"developer",
	"edge",
	"endpoint",
	"gateway",
	"ingress",
	"kubernetes",
	"local",
	"oauth",
	"observability",
	"policy",
	"rate",
	"release",
	"secure",
	"traffic",
	"tunnel",
	"webhook",
];
let seed = 1;
function next(): number {
	seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
	return seed;
}

export const posts: string[] = Array.from({ length: 500 }, (_, index) => {
	const slug = Array.from({ length: 4 + (next() % 3) }, () => words[next() % words.length]).join(
		"-",
	);
	return `/blog/${slug}-${String(index)}`;
});
