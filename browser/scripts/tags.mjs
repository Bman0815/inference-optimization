// Derive browseable tags from the explicitly recorded hardware and model fields.
// Raw labels remain in the Markdown and API for benchmark context.
const unique = (values) => [
  ...new Set(values.map((s) => s.trim()).filter(Boolean)),
];

export function hardwareTags(values) {
  return unique(
    values.flatMap((value) => {
      const text = String(value);
      const matches = text.match(
        /\b(?:RTX\s+(?:PRO\s+)?(?:A?\d{4})(?:\s+Ti)?|GTX\s+\d{4}|[HAB]\d{3}(?:[A-Z])?|GB\d{3}|MI\d{3}[A-Z]?|V100|P100|T4|L40S?|L4|A[246]\d{3}|Apple\s+M\d+(?:\s+(?:Pro|Max|Ultra))?|i[3579]-\d{4,5}[A-Z]*|Ryzen\s+[3579]\s+\d{4}[A-Z0-9]*)\b/gi,
      );
      if (!matches) return [text];
      return matches.map((tag) =>
        tag
          .replace(/\s+/g, " ")
          .toUpperCase()
          .replace(/\bTI$/, "Ti")
          .replace(/^APPLE /, "Apple ")
          .replace(/^I([3579])-/, "i$1-")
          .replace(/^RYZEN /, "Ryzen "),
      );
    }),
  );
}

export function modelTags(values) {
  return unique(
    values.flatMap((value) => {
      const text = String(value);
      // Keep named model variants where the field names them explicitly.
      const qwen =
        text.match(
          /\bQwen\d+(?:\.\d+)?(?:[- ](?:Flash-Next|\d+(?:\.\d+)?B(?:-A\d+(?:\.\d+)?B|-\d+(?:\.\d+)?B)?))?/gi,
        ) || [];
      const deepseek =
        text.match(/\bDeepSeek[- ]V\d+(?:\.\d+)?(?:-Flash(?:-\d{4})?)?/gi) ||
        [];
      const muse =
        text.match(/\bMuse Spark(?: Open 816B-A42B(?: NVFP4)?)?/gi) || [];
      const named = [
        ...qwen.map((t) => t.replace(/ (\d)/, "-$1")),
        ...deepseek.map((t) => t.replace("DeepSeek ", "DeepSeek-")),
        ...muse,
      ];
      // A different named backbone may also appear in parentheses. Retain the
      // primary model rather than silently replacing it with that backbone.
      if (!named.length || !/^(?:Qwen\d|DeepSeek[- ]V|Muse Spark)/i.test(text))
        named.unshift(text);
      return named;
    }),
  );
}

export function tagsFor(technique) {
  return {
    hardware_tags: hardwareTags(technique.hardware),
    model_tags: modelTags(technique.models),
  };
}
