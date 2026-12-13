const blocked = /\b(?:f+[\W_]*u+[\W_]*c+[\W_]*k+(?:ing|ed|ers?|s)?|s+[\W_]*u+[\W_]*c+[\W_]*k+(?:ing|ed|ers?|s)?|s+[\W_]*[e3]+[\W_]*x+)\b/i;
export const blockedLanguage = text => blocked.test(text.normalize('NFKC'));
