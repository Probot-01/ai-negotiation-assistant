/**
 * PROTOTYPE NOTE: this lexicon-based approach is a fast, zero-latency approximation. For production, replace with a fine-tuned classifier (small BERT-based model on negotiation transcripts) for better accuracy, especially with sarcasm, industry-specific language, and non-English patterns. Keep this as a FAST FALLBACK even after a real classifier is added — it runs in milliseconds vs a model inference call.
 */

export interface SentimentSignal {
  hedgeScore: number;
  resistanceLevel: 'low' | 'medium' | 'high';
  enthusiasmMarkers: number;
  dominantSpeaker: 'us' | 'them' | 'balanced';
}

export interface SentimentTurn {
  speaker: 'us' | 'them';
  text: string;
}

const HEDGE_PHRASES = [
  "perhaps", "maybe", "we'd need to check", "i'm not sure",
  "it depends", "possibly", "we'll have to see", "honestly"
];

const RESISTANCE_PHRASES = [
  "that won't work", "we can't do that", "that's not possible",
  "that's too much", "we need more time", "quite tight"
];

const ENTHUSIASM_PHRASES = [
  "that makes sense", "i like that", "let's do that",
  "great point", "absolutely", "definitely interested"
];

/**
 * Helper to count occurrences of any phrase in a given text.
 */
function countMatches(text: string, phrases: string[]): number {
  const lowerText = text.toLowerCase();
  return phrases.reduce((count, phrase) => {
    let occurrences = 0;
    let pos = 0;
    while ((pos = lowerText.indexOf(phrase, pos)) !== -1) {
      occurrences++;
      pos += phrase.length;
    }
    return count + occurrences;
  }, 0);
}

export function analyzeSentiment(recentTurns: SentimentTurn[]): SentimentSignal {
  // Extract counterparty's last 10 turns
  const theirTurns = recentTurns.filter(t => t.speaker === 'them');
  const theirLast10 = theirTurns.slice(-10);
  
  let hedgeOccurrences = 0;
  let resistanceOccurrences = 0;
  let enthusiasmMarkers = 0;

  for (const turn of theirLast10) {
    hedgeOccurrences += countMatches(turn.text, HEDGE_PHRASES);
    resistanceOccurrences += countMatches(turn.text, RESISTANCE_PHRASES);
    enthusiasmMarkers += countMatches(turn.text, ENTHUSIASM_PHRASES);
  }

  // hedgeScore = count / total_their_turns (capped at 1.0)
  const totalTheirLast10 = theirLast10.length;
  const hedgeScore = totalTheirLast10 > 0 
    ? Math.min(hedgeOccurrences / totalTheirLast10, 1.0) 
    : 0;

  // Resistance Level: 0-1 = low, 2-3 = medium, 4+ = high
  let resistanceLevel: 'low' | 'medium' | 'high' = 'low';
  if (resistanceOccurrences >= 4) {
    resistanceLevel = 'high';
  } else if (resistanceOccurrences >= 2) {
    resistanceLevel = 'medium';
  }

  // Dominant Speaker: >65% word share
  let ourWords = 0;
  let theirWords = 0;
  
  for (const turn of recentTurns) {
    const wordCount = turn.text.trim().split(/\s+/).length;
    if (turn.speaker === 'us') ourWords += wordCount;
    else theirWords += wordCount;
  }

  const totalWords = ourWords + theirWords;
  let dominantSpeaker: 'us' | 'them' | 'balanced' = 'balanced';
  
  if (totalWords > 0) {
    const ourRatio = ourWords / totalWords;
    const theirRatio = theirWords / totalWords;
    
    if (ourRatio > 0.65) dominantSpeaker = 'us';
    else if (theirRatio > 0.65) dominantSpeaker = 'them';
  }

  return {
    hedgeScore,
    resistanceLevel,
    enthusiasmMarkers,
    dominantSpeaker
  };
}
