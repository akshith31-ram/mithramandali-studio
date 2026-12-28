import React from 'react';
import { Streamdown } from 'streamdown/core';
import 'streamdown/styles.css';

interface MarkdownStreamBlockProps {
  content: string;
  isStreaming?: boolean;
  className?: string;
}

export const MarkdownStreamBlock: React.FC<MarkdownStreamBlockProps> = React.memo(
  ({ content, isStreaming = false, className = '' }) => {
    return (
      <div
        className={`font-telugu text-[13px] leading-relaxed text-[var(--text-primary)] space-y-2 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:text-[13px] [&_h3]:font-semibold [&_h3]:text-[var(--mandali-gold-ink)] [&_h4]:text-xs [&_h4]:font-semibold [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_code]:font-mono [&_code]:text-[11px] [&_code]:bg-black/40 [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_pre]:bg-[var(--bg-canvas)] [&_pre]:border [&_pre]:border-[var(--border-subtle)] [&_pre]:p-2.5 [&_pre]:rounded-[5px] [&_pre]:overflow-x-auto [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--mandali-gold)] [&_blockquote]:pl-3 [&_blockquote]:text-[var(--text-secondary)] [&_table]:w-full [&_table]:border-collapse [&_th]:text-left [&_th]:text-[11px] [&_th]:p-1.5 [&_th]:border-b [&_th]:border-[var(--border-subtle)] [&_td]:p-1.5 [&_td]:border-b [&_td]:border-[var(--border-subtle)]/60 ${className}`}
      >
        <Streamdown
          mode={isStreaming ? 'streaming' : 'static'}
          isAnimating={isStreaming}
          parseIncompleteMarkdown={true}
        >
          {content}
        </Streamdown>
      </div>
    );
  }
);

MarkdownStreamBlock.displayName = 'MarkdownStreamBlock';
