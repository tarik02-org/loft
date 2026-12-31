/** What a service is called whose address ends so. Its mark has the same name in the app. */
const HOSTS: ReadonlyArray<readonly [host: string, service: string]> = [
  ["openai.com", "GPT"],
  ["anthropic.com", "Anthropic"],
  ["googleapis.com", "Google"],
  ["openrouter.ai", "OpenRouter"],
  ["groq.com", "Groq"],
  ["together.xyz", "Together AI"],
  ["together.ai", "Together AI"],
  ["fireworks.ai", "Fireworks AI"],
  ["deepinfra.com", "DeepInfra"],
  ["cerebras.ai", "Cerebras"],
  ["azure.com", "Azure"],
  ["amazonaws.com", "AWS"],
  ["githubcopilot.com", "GitHub"],
  ["github.ai", "GitHub"],
  ["ollama.com", "Ollama"],
  ["perplexity.ai", "Perplexity"],
  ["huggingface.co", "Hugging Face"],
  ["vercel.sh", "Vercel"],
  ["cloudflare.com", "Cloudflare"],
  ["siliconflow.cn", "SiliconFlow"],
  ["siliconflow.com", "SiliconFlow"],
  ["sambanova.ai", "SambaNova"],
  ["nebius.com", "Nebius"],
  ["novita.ai", "Novita AI"],
  ["replicate.com", "Replicate"],
  ["aliyuncs.com", "Alibaba Cloud"],
  ["opencode.ai", "OpenCode"],
  ["deepseek.com", "DeepSeek"],
  ["mistral.ai", "Mistral"],
  ["moonshot.ai", "Kimi"],
  ["moonshot.cn", "Kimi"],
  ["z.ai", "GLM"],
  ["bigmodel.cn", "GLM"],
  ["minimax.io", "MiniMax"],
  ["minimax.cn", "MiniMax"],
  ["x.ai", "Grok"],
  ["nvidia.com", "NVIDIA"],
  ["cohere.ai", "Cohere"],
  ["cohere.com", "Cohere"],
  ["stepfun.com", "StepFun"],
];
/**
 * The mark of the service at an address; `null` for one that nobody knows, such as a gateway of one's own. Only the name
 * of the host says it: a port, or what a person calls a provider, could make one look like somebody else.
 */
export const usualMarkOf = (baseUrl: string): string | null => {
  if (!URL.canParse(baseUrl)) {
    return null;
  }
  const { hostname } = new URL(baseUrl);
  return HOSTS.find(([host]) => hostname === host || hostname.endsWith(`.${host}`))?.[1] ?? null;
};
