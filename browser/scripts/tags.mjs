// Derive browseable tags from the explicitly recorded hardware and model fields.
// Raw labels remain in the Markdown and API for benchmark context.
const unique = (values) => [
  ...new Set(values.map((s) => s.trim()).filter(Boolean)),
];

// Only named devices, architecture families, and explicit platform classes
// become facets. Clock rates, memory capacity, topology and other observations
// remain in the original hardware field.
const devicePatterns = [
  [
    /\bRTX\s+(?:PRO\s+)?(?:A?\d{4})(?:\s+(?:Ti|SUPER|Ada|Laptop))?(?:\s+SUPER)?\b/gi,
    (s) =>
      s
        .toUpperCase()
        .replace(/\bTI\b/g, "Ti")
        .replace(/\bADA\b/g, "Ada")
        .replace(/\bLAPTOP\b/g, "Laptop"),
  ],
  [
    /\bGTX\s+\d{3,4}(?:\s+Ti)?\b/gi,
    (s) => s.toUpperCase().replace(/\bTI\b/g, "Ti"),
  ],
  [
    /\b(?:A10|A40|A100|H20(?:-3e)?|H100|H200|H800|B200|B300|GB10|GB200|GB300|GH200|V100|P100|T4|L40S?|L4|MI(?:50|60|\d{3}[A-Z]?)|CMP 170HX|K20m)\b/gi,
    (s) => s.toUpperCase().replace("H20-3E", "H20"),
  ],
  [/\b(?:A4000|A6000)\b/gi, (s) => "RTX " + s.toUpperCase()],
  [
    /\b(?:RX\s+)?(?:5700|6800|6900|7900|9070)\s+(?:XT|XTX)\b|\bRX\s+6800\b/gi,
    (s) => "RX " + s.toUpperCase().replace(/^RX\s+/, ""),
  ],
  [
    /\bRadeon\s+(?:AI PRO R9700|780M|8060S|VII)\b/gi,
    (s) => "Radeon " + s.slice(7).toUpperCase(),
  ],
  [
    /\b(?:Apple\s+)?M[1-9]\s+(?:Pro|Max|Ultra)\b/gi,
    (s) =>
      "Apple " +
      s
        .replace(/^Apple\s+/i, "")
        .replace(
          /\b(pro|max|ultra)\b/gi,
          (v) => v[0].toUpperCase() + v.slice(1).toLowerCase(),
        ),
  ],
  [
    /\bi[3579]-\d{4,5}[A-Z]*\b/gi,
    (s) => s.toLowerCase().replace(/[a-z]+$/i, (v) => v.toUpperCase()),
  ],
  [
    /\bRyzen\s+(?:[3579]\s+)?(?:\d{4}[A-Z0-9]*|\d{3})\b/gi,
    (s) => "Ryzen " + s.slice(6).toUpperCase(),
  ],
  [
    /\b(?:Xeon\s+(?:(?:Gold|Platinum)\s+)?(?:E5-\d{4}(?:\s+v\d)?|\d{4}[A-Z]*)(?:\+)?|EPYC(?:\s+[79][A-Z0-9]{3})?|Threadripper PRO \d{4}[A-Z]*|Core Ultra \d \d{3}[A-Z]*(?: Plus)?)(?!\w)/gi,
    (s) => s.replace(/^Xeon (?:Gold |Platinum )?/i, "Xeon "),
  ],
  [
    /\b(?:Intel Arc(?: Pro)? [AB]\d{2,3}|Ascend 950|DGX Spark|DGX-1|Strix Halo)\b/gi,
    (s) => s,
  ],
];

const platformPatterns = [
  [/\b(?:NVIDIA|CUDA)\b/i, "NVIDIA GPU"],
  [/\b(?:AMD (?:HIP|GPU|gfx)|HIP GPUs?|ROCm)\b/i, "AMD GPU"],
  [/\bApple silicon\b/i, "Apple Silicon"],
  [/\b(?:CPU|CPUs|x86)\b/i, "CPU"],
  [/\b(?:GPU|GPUs)\b/i, "GPU"],
  [/\bNVMe\b/i, "NVMe"],
  [
    /\b(?:Volta|Turing|Ampere|Hopper|Blackwell|Rubin|Kepler|Maxwell|Pascal)\b/gi,
    (s) => "NVIDIA " + s[0].toUpperCase() + s.slice(1).toLowerCase(),
  ],
  [
    /\b(?:CDNA|RDNA)\s*\d*\b/gi,
    (s) => "AMD " + s.toUpperCase().replace(/\s/g, ""),
  ],
  [/\bsm_?\d{2,3}[af]?\b/gi, (s) => s.toLowerCase().replace(/^sm_?/, "SM ")],
  [/\bgfx\d{2,4}\b/gi, (s) => s.toLowerCase()],
  [
    /\b(?:Zen\s*[2-5]|Haswell|Broadwell|Ice Lake|Cascade Lake|Comet Lake)\b/gi,
    (s) => s,
  ],
];

export function hardwareTags(values) {
  return unique(
    values.flatMap((value) => {
      const text = value
        .replace(/\b(\d+)x(?=[A-Za-z])/g, "$1x ")
        .replace(/\b(RTX\s+\d{4})(?:\s*\/\s*(?:\d{4}|A\d{4}))+/gi, (s) =>
          s
            .split("/")
            .map((part, i) => (i ? "RTX " + part.trim() : part.trim()))
            .join(" / "),
        )
        .replace(/\b(RTX\s+\d{4})s\b/gi, "$1");
      const matches = devicePatterns.flatMap(([pattern, normalize]) =>
        Array.from(text.matchAll(pattern), (match) => normalize(match[0])),
      );
      if (matches.length)
        return matches.map((tag) =>
          tag === "Ryzen 7950X" ? "Ryzen 9 7950X" : tag,
        );
      const platforms = platformPatterns.flatMap(([pattern, label]) =>
        typeof label === "string"
          ? pattern.test(text)
            ? [label]
            : []
          : Array.from(text.matchAll(pattern), (match) => label(match[0])),
      );
      // Prefer the explicitly named platform or architecture over the generic GPU.
      return platforms.length > 1
        ? platforms.filter((tag) => tag !== "GPU")
        : platforms;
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
