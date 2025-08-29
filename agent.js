#!/usr/bin/env node

import "dotenv/config";
import readline from "readline";
import chalk from "chalk";
import { Agent, run, tool } from "@openai/agents";
import { z } from "zod";
import { chromium } from "playwright";
import figlet from "figlet";

let browser = null;
let page = null;

// ----- CLI Setup -----
const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  prompt: chalk.greenBright("🌐 You: "),
});

// ----- Helper for logs -----
const log = {
  info: (msg) => console.log(chalk.blueBright(`ℹ️  ${msg}`)),
  success: (msg) => console.log(chalk.greenBright(`✅ ${msg}`)),
  error: (msg) => console.log(chalk.redBright(`❌ ${msg}`)),
  processing: (msg) => console.log(chalk.yellowBright(`⏳ ${msg}`)),
};

// ----- Enhanced Navigation Tools -----

export const searchAndNavigateTool = tool({
  name: "search_and_navigate",
  description: "Searches for a website and navigates to it. Handles URLs, domain names, or website names.",
  parameters: z.object({ 
    query: z.string().describe("Website name, domain, or search query (e.g. 'github.com', 'Facebook', 'Netflix signup')") 
  }),
  async execute({ query }) {
    log.processing(`Searching for: ${query}...`);
    
    if (!browser) browser = await chromium.launch({ headless: false });
    if (!page) page = await browser.newPage();
    
    // Check if it's already a URL
    if (query.match(/^https?:\/\//)) {
      await page.goto(query, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(2000);
      log.success(`Navigated to: ${query}`);
      return `Navigated to: ${query}`;
    }
    
    // Check if it's a domain name
    if (query.match(/\.\w{2,}$/)) {
      const url = query.startsWith('www.') ? `https://${query}` : `https://www.${query}`;
      try {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 10000 });
        await page.waitForTimeout(2000);
        log.success(`Navigated to: ${url}`);
        return `Navigated to: ${url}`;
      } catch (error) {
        log.info(`Direct navigation failed, trying search instead...`);
      }
    }
    
    // Use Google search as fallback
    await page.goto(`https://www.google.com/search?q=${encodeURIComponent(query)}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2000);
    
    // Click on first search result
    try {
      await page.click('h3');
      await page.waitForTimeout(3000);
      const currentUrl = page.url();
      log.success(`Found and navigated to: ${currentUrl}`);
      return `Found and navigated to: ${currentUrl}`;
    } catch (error) {
      log.error(`Failed to click first search result: ${error.message}`);
      throw error;
    }
  },
});

export const findLinkTool = tool({
  name: "find_link",
  description: "Finds and analyzes links on current page based on text content or keywords.",
  parameters: z.object({ 
    keywords: z.string().describe("Keywords to search for in link text (e.g. 'signup', 'register', 'login', 'sign up')") 
  }),
  async execute({ keywords }) {
    if (!page) throw new Error("No page is open. Use search_and_navigate first.");
    log.processing(`Searching for links containing: ${keywords}...`);
    
    const links = await page.evaluate((searchKeywords) => {
      const linkElements = document.querySelectorAll('a[href]');
      const foundLinks = [];
      
      linkElements.forEach(link => {
        const text = link.innerText.toLowerCase().trim();
        const href = link.href;
        const keywords = searchKeywords.toLowerCase().split(',').map(k => k.trim());
        
        const matches = keywords.some(keyword => 
          text.includes(keyword) || 
          href.toLowerCase().includes(keyword)
        );
        
        if (matches && href && !href.startsWith('javascript:')) {
          foundLinks.push({
            text: link.innerText.trim(),
            href: href,
            selector: link.id ? `#${link.id}` : 
                     link.className ? `a.${link.className.split(' ')[0]}` : 
                     `a[href="${href}"]`
          });
        }
      });
      
      return foundLinks.slice(0, 10); // Return top 10 matches
    }, keywords);
    
    if (links.length === 0) {
      log.info(`No links found for keywords: ${keywords}`);
      return `No links found for keywords: ${keywords}`;
    }
    
    log.success(`Found ${links.length} matching links`);
    return {
      message: `Found ${links.length} matching links`,
      links: links
    };
  },
});

export const navigateToLinkTool = tool({
  name: "navigate_to_link",
  description: "Clicks on a link to navigate to it.",
  parameters: z.object({ 
    selector: z.string().describe("CSS selector of the link to click"),
    text: z.string().describe("Expected link text for verification")
  }),
  async execute({ selector, text }) {
    if (!page) throw new Error("No page is open.");
    log.processing(`Navigating to link: ${selector}${text ? ` (${text})` : ''}...`);
    
    try {
      await page.waitForSelector(selector, { timeout: 10000, state: 'visible' });
      
      // Verify link text if provided
      if (text) {
        const linkText = await page.textContent(selector);
        if (!linkText.toLowerCase().includes(text.toLowerCase())) {
          log.error(`Link text mismatch. Expected: ${text}, Found: ${linkText}`);
        }
      }
      
      await page.click(selector);
      await page.waitForTimeout(3000); // Wait for navigation
      
      const currentUrl = page.url();
      log.success(`Successfully navigated to: ${currentUrl}`);
      return `Successfully navigated to: ${currentUrl}`;
      
    } catch (error) {
      log.error(`Failed to navigate to link ${selector}: ${error.message}`);
      throw error;
    }
  },
});

export const getCurrentPageInfoTool = tool({
  name: "get_page_info",
  description: "Gets current page URL, title, and basic information.",
  parameters: z.object({}),
  async execute() {
    if (!page) throw new Error("No page is open.");
    
    const info = await page.evaluate(() => {
      return {
        url: window.location.href,
        title: document.title,
        domain: window.location.hostname,
        hasSignupForm: !!(
          document.querySelector('form[action*="signup"]') ||
          document.querySelector('form[action*="register"]') ||
          document.querySelector('input[name*="email"]') ||
          document.querySelector('input[type="email"]')
        )
      };
    });
    
    log.info(`Current page: ${info.title} (${info.url})`);
    return info;
  },
});

// ----- Original Tools (keeping existing functionality) -----
export const openPageTool = tool({
  name: "open_page",
  description: "Opens a browser page at the given URL",
  parameters: z.object({ url: z.string() }),
  async execute({ url }) {
    log.processing(`Opening page: ${url}...`);
    if (!browser) browser = await chromium.launch({ headless: false });
    page = await browser.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1000);
    log.success(`Page opened: ${url}`);
    return `Page opened: ${url}`;
  },
});

export const scrapeFormTool = tool({
  name: "scrape_form",
  description: "Scrapes all interactive elements on current page for LLM selector choice.",
  parameters: z.object({}),
  async execute() {
    if (!page) throw new Error("No page is open. Use search_and_navigate first.");
    log.processing("Scraping interactive elements...");
    await page.waitForTimeout(2000);

    const elements = await page.evaluate(() => {
      const nodeList = document.querySelectorAll(
        "input, textarea, select, button, [role='button']"
      );
      return Array.from(nodeList).map((el) => {
        const label =
          el.labels?.[0]?.innerText?.trim() ||
          el.placeholder?.trim() ||
          el.getAttribute("aria-label") ||
          el.innerText?.trim() ||
          "";
        let selector = "";
        if (el.id) selector = `#${el.id}`;
        else if (el.name)
          selector = `${el.tagName.toLowerCase()}[name="${el.name}"]`;
        else if (el.className)
          selector = `${el.tagName.toLowerCase()}.${el.className
            .toString()
            .replace(/\s+/g, ".")}`;
        else selector = el.tagName.toLowerCase();
        return {
          tag: el.tagName.toLowerCase(),
          type: el.type || el.tagName.toLowerCase(),
          label,
          selector,
        };
      });
    });

    log.success(`Found ${elements.length} interactive elements.`);
    return elements;
  },
});

export const typeTool = tool({
  name: "type_text",
  description: "Types text into input safely (triggers events).",
  parameters: z.object({ 
    selector: z.string(), 
    text: z.string()
  }),
  async execute({ selector, text }) {
    if (!page) throw new Error("No page is open.");
    log.processing(`Typing "${text}" into ${selector}...`);
    
    try {
      await page.waitForSelector(selector, { timeout: 10000, state: 'visible' });
      await page.click(selector);
      await page.waitForTimeout(300);
      await page.keyboard.press('Control+A');
      await page.waitForTimeout(100);
      await page.keyboard.press('Delete');
      await page.waitForTimeout(100);
      
      for (let char of text) {
        await page.keyboard.type(char);
        await page.waitForTimeout(50);
      }
      
      await page.evaluate((sel) => {
        const element = document.querySelector(sel);
        if (element) {
          element.dispatchEvent(new Event('input', { bubbles: true }));
          element.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }, selector);
      
      await page.waitForTimeout(200);
      await page.keyboard.press('Tab');
      
      const actualValue = await page.inputValue(selector);
      
      if (actualValue === text) {
        log.success(`Successfully typed "${text}" into ${selector}`);
        return `Successfully typed "${text}" into ${selector}`;
      } else {
        log.error(`Expected "${text}" but got "${actualValue}" in ${selector}`);
        await page.fill(selector, text);
        await page.evaluate((sel) => {
          const element = document.querySelector(sel);
          if (element) {
            element.dispatchEvent(new Event('input', { bubbles: true }));
            element.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }, selector);
        return `Fallback: filled "${text}" into ${selector}`;
      }
      
    } catch (error) {
      log.error(`Failed to type into ${selector}: ${error.message}`);
      try {
        await page.fill(selector, text);
        return `Fallback fill: "${text}" into ${selector}`;
      } catch (fallbackError) {
        throw new Error(`All typing methods failed for ${selector}: ${error.message}`);
      }
    }
  },
});

export const clickTool = tool({
  name: "click_element",
  description: "Clicks an element by selector",
  parameters: z.object({ selector: z.string() }),
  async execute({ selector }) {
    if (!page) throw new Error("No page is open.");
    log.processing(`Clicking element ${selector}...`);
    
    try {
      await page.waitForSelector(selector, { timeout: 10000, state: 'visible' });
      await page.waitForFunction((sel) => {
        const element = document.querySelector(sel);
        return element && !element.disabled;
      }, selector);
      
      await page.click(selector);
      await page.waitForTimeout(500);
      
      log.success(`Clicked element: ${selector}`);
      return `Clicked ${selector}`;
      
    } catch (error) {
      log.error(`Failed to click ${selector}: ${error.message}`);
      throw error;
    }
  },
});

export const scrollTool = tool({
  name: "scroll",
  description: "Scroll page by x/y pixels",
  parameters: z.object({
    x: z.number().default(0),
    y: z.number().default(500),
  }),
  async execute({ x, y }) {
    if (!page) throw new Error("No page is open.");
    log.processing(`Scrolling by (${x}, ${y})...`);
    await page.mouse.wheel(x, y);
    await page.waitForTimeout(300);
    log.success(`Scrolled by (${x}, ${y})`);
    return `Scrolled by (${x}, ${y})`;
  },
});

export const submitFormTool = tool({
  name: "submit_form",
  description: "Submits a form containing a given selector",
  parameters: z.object({ selector: z.string() }),
  async execute({ selector }) {
    if (!page) throw new Error("No page is open.");
    log.processing(`Submitting form with selector ${selector}...`);
    
    try {
      await page.waitForSelector(selector, { timeout: 5000 });
      
      const result = await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return "ELEMENT_NOT_FOUND";
        const form = el.closest("form");
        if (!form) return "NO_FORM_FOUND";
        form.submit();
        return "FORM_SUBMITTED";
      }, selector);
      
      await page.waitForTimeout(1000);
      
      log.success(`Form submission status: ${result}`);
      return result;
      
    } catch (error) {
      log.error(`Failed to submit form: ${error.message}`);
      throw error;
    }
  },
});

export const closeBrowserTool = tool({
  name: "close_browser",
  description: "Closes browser",
  parameters: z.object({}),
  async execute() {
    if (!browser) return "No browser to close";
    log.processing("Closing browser...");
    await browser.close();
    browser = null;
    page = null;
    log.success("Browser closed successfully");
    return "Browser closed successfully";
  },
});

export const verifyFieldTool = tool({
  name: "verify_field",
  description: "Verifies the current value of an input field",
  parameters: z.object({ selector: z.string() }),
  async execute({ selector }) {
    if (!page) throw new Error("No page is open.");
    
    try {
      const value = await page.inputValue(selector);
      log.info(`Field ${selector} current value: "${value}"`);
      return `Field ${selector} has value: "${value}"`;
    } catch (error) {
      log.error(`Failed to verify field ${selector}: ${error.message}`);
      return `Failed to verify field ${selector}`;
    }
  },
});

// ----- Enhanced Autonomous Agent -----
let message = [];

const websiteAutomationAgent = new Agent({
  name: "GlobalBrowserAgent",
  model: "gpt-4o",
  parallelToolCalls: false,
  instructions: `
    You are a global autonomous browser agent CLI 🧠 with enhanced navigation capabilities.

    NAVIGATION WORKFLOW:
    1. When user says "go to [website]" or mentions a website:
      - Use search_and_navigate to find and navigate to the website
      - Use get_page_info to understand current page
      - If they mention "signup" or "register", use find_link to locate signup/register links
      - Use navigate_to_link to go to the appropriate page

    2. For signup/login forms:
      - First navigate to the correct page using the navigation tools
      - Then use scrape_form to find all form elements
      - Fill forms step by step as described below

    FORM FILLING WORKFLOW:
    1. Use scrape_form to identify all input fields
    2. Fill ONE field at a time with proper delays
    3. Verify each field after typing using verify_field
    4. Only proceed when current field is confirmed correct
    5. Submit form only after ALL fields are verified

    EXAMPLE COMMANDS YOU CAN HANDLE:
    - "Go to GitHub and fill signup form"
    - "Navigate to Netflix signup page"
    - "Find Facebook and create account"
    - "Go to reddit.com/register"


    Always provide detailed summaries and verify field values when filling forms.
    Be proactive in finding signup/register links when users mention account creation.
    Strictly : call each tool one by one for example call type tool for each feild one by one .
  `,
  tools: [
    searchAndNavigateTool,
    findLinkTool,
    navigateToLinkTool,
    getCurrentPageInfoTool,
    openPageTool,
    scrapeFormTool,
    clickTool,
    typeTool,
    scrollTool,
    submitFormTool,
    closeBrowserTool,
    verifyFieldTool,
  ],
});

// ----- Chat -----
async function chatWithAgent(query) {
  log.processing(`Processing query: "${query}"...`);
  const result = await run(
    websiteAutomationAgent,
    message.concat({ role: "user", content: query }),
    { maxTurns: 50,  }
  );
  message = result.history;
  log.success("✅ Task completed.\n");
  return result.finalOutput;
}

// ----- CLI -----
console.log(
  chalk.blue(
    figlet.textSync("Web Autonomous CLI", {
      font: "Standard",
      horizontalLayout: "default",
      verticalLayout: "default",
      width: 120,
      whitespaceBreak: true
    })
  )
);
console.log(
  chalk.greenBright(
    "🌐 Enhanced with smart navigation! Try commands like:\n" +
    "• 'Go to GitHub and fill signup form'\n" +
    "• 'Navigate to Netflix registration'\n" +
    "• 'Find Facebook signup page'\n\n" +
    "Type your commands below (type 'exit' to quit).\n"
  )
);

rl.prompt();

rl.on("line", async (line) => {
  const input = line.trim();
  if (input.toLowerCase() === "exit") {
    rl.close();
    return;
  }
  try {
    const answer = await chatWithAgent(input);
    console.log(chalk.cyan("🤖 Agent : ") + answer + "\n");
  } catch (err) {
    log.error(err.message);
  }
  rl.prompt();
}).on("close", () => {
  log.info("Chat ended. 👋");
  process.exit(0);
});