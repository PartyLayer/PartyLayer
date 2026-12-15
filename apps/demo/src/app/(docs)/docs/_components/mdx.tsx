import type { MDXComponents } from 'mdx/types';
import { Callout, Card, Cards, DocLink, Step, Steps, Table, heading } from './blocks';
import { CodeBlock } from './code';
import { CodeBlockTab, CodeBlockTabs, CodeBlockTabsList, CodeBlockTabsTrigger, Tab, Tabs } from './tabs';

/** The components an MDX docs page can use, and the elements it maps. */
export function getMDXComponents(components?: MDXComponents): MDXComponents {
  return {
    h2: heading('h2'),
    h3: heading('h3'),
    h4: heading('h4'),
    a: DocLink,
    pre: CodeBlock,
    table: Table,
    Callout,
    Steps,
    Step,
    Cards,
    Card,
    Tabs,
    Tab,
    CodeBlockTabs,
    CodeBlockTabsList,
    CodeBlockTabsTrigger,
    CodeBlockTab,
    ...components,
  };
}
