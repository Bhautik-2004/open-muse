/** Services with an official MCP server that people can sign in to. */
export type Service = {
  name: string
  url: string
  about: string
  /** Set when the service only accepts apps registered by hand. */
  setup?: { link: string; steps: string[]; note?: string }
}

const google = (api: string, scopes: string): Service["setup"] => ({
  link: "https://console.cloud.google.com/auth/clients",
  steps: [
    `In a Google Cloud project, turn on both the ${api} API and the ${api} MCP API. They are separate.`,
    "Set up the consent screen, and add your own address as a test user.",
    `Under Data Access, add these scopes: ${scopes}.`,
    "Create a client of type “Web application” with the redirect address below.",
  ],
  note: "One client works for Gmail, Calendar and Drive. While the Google app is in testing, Google ends the sign-in after 7 days.",
})

export const SERVICES: Service[] = [
  {
    name: "Notion",
    url: "https://mcp.notion.com/mcp",
    about: "Pages and databases",
  },
  {
    name: "Todoist",
    url: "https://ai.todoist.net/mcp",
    about: "Tasks and projects",
  },
  {
    name: "Canva",
    url: "https://mcp.canva.com/mcp",
    about: "Find and make designs",
  },
  {
    name: "Linear",
    url: "https://mcp.linear.app/mcp",
    about: "Issues and projects",
  },
  {
    name: "Atlassian",
    url: "https://mcp.atlassian.com/v1/mcp",
    about: "Jira and Confluence",
  },
  {
    name: "Zapier",
    url: "https://mcp.zapier.com/api/v1/connect",
    about: "Actions in thousands of apps",
  },
  {
    name: "Vercel",
    url: "https://mcp.vercel.com",
    about: "Projects, deployments and logs",
  },
  {
    name: "Netlify",
    url: "https://mcp.netlify.com/mcp",
    about: "Sites and deployments",
  },
  {
    name: "Supabase",
    url: "https://mcp.supabase.com/mcp",
    about: "Databases and projects",
  },
  {
    name: "Sentry",
    url: "https://mcp.sentry.dev/mcp",
    about: "Errors in your apps",
  },
  {
    name: "Hugging Face",
    url: "https://huggingface.co/mcp?login",
    about: "Models, datasets and papers",
  },
  {
    name: "Stripe",
    url: "https://mcp.stripe.com",
    about: "Payments and customers",
  },
  {
    name: "PayPal",
    url: "https://mcp.paypal.com/mcp",
    about: "Invoices and payments",
  },
  {
    name: "Gmail",
    url: "https://gmailmcp.googleapis.com/mcp/v1",
    about: "Read mail, write drafts and send",
    setup: google("Gmail", "gmail.readonly, gmail.compose"),
  },
  {
    name: "Google Calendar",
    url: "https://calendarmcp.googleapis.com/mcp/v1",
    about: "Events and free time",
    setup: google(
      "Google Calendar",
      "calendar.calendarlist.readonly, calendar.events.freebusy, calendar.events"
    ),
  },
  {
    name: "Google Drive",
    url: "https://drivemcp.googleapis.com/mcp/v1",
    about: "Find, read and add files",
    setup: google("Google Drive", "drive.readonly, drive.file"),
  },
  {
    name: "GitHub",
    url: "https://api.githubcopilot.com/mcp/",
    about: "Code, issues and pull requests",
    setup: {
      link: "https://github.com/settings/applications/new",
      steps: [
        "Register a new OAuth app. Any name and homepage will do.",
        "Use the address below as the authorization callback URL.",
        "Generate a client secret.",
      ],
    },
  },
]
