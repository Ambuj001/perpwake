# Build directions

This is a record of the product direction used for the event build. The quoted excerpts and project prompts below are from the owner. The engineering decisions are labeled separately. The full current specification is in the PRD. [Foundation specification](../HACKATHON-PRD.md)

| Stage | Owner’s direction | Result |
| --- | --- | --- |
| Start | “First, let's create the repo and start the work.” | Public PerpWake repository, initial decision policy and synthetic test scenarios. |
| Foundation | “First, I want you to do full research and create our first foundation step.” The owner clarified, “you have to do everything and start our implementation and coding and everything.” | Implement recording and replay, check against real observations, and show where sponsor integration begins. |
| Source selection | “Also, use and analyze the full post and folder repos that are given, and make sure you use them when they are needed.” | Ten design references reviewed and pinned. Diagram Design informed both architecture maps. |
| Expansion | “We will have to use at least 5 currencies” and “draw the simplest diagram and show it to me: how our end product will be working after all the development that we will do”. | Five crypto assets plus the equity-linked NVDA contract. Published target workflow with current and planned capabilities identified. |

**Engineering decisions made with Codex.** Start in paper mode. Use a primary and a confirming reference. Compare prices using observations available before the decision and deduct estimated costs. Require a usable book for each subscribed instrument and venue. Keep the historical two-market replay reproducible. Use BTC, ETH, SOL, XRP and DOGE after checking contract identity on each venue. Expose treasury work as a separate Hedera operation and use ENS for report discovery.

## Project prompts available from the event build

**Repository kickoff**

> Yeah, this name is good. Let's create a public repository, and I will give you the GitHub mails to my team members later on. First, let's create the repo and start the work. In between, I will give you my team members' email so that you can give it and add it there.

**Foundation brief**

> Now the time has come. We have to start from zero, and we will plan the whole architecture and everything for the foundation. We will now make our foundation ready, and after that, we will go to the next step.
>
> First, I want you to do full research and create our first foundation step. If you need anything in between, I can provide it to you. Let's start the work and make sure everything is picture-perfectly done. Nothing is being created. After we go on to the later stage, let's start. I think it's time. Make sure you do everything with proper research and proper planning.

**Clarification on implementation and reference material**

> zNo, you have to do everything and start our implementation and coding and everything. Also, I'm giving you a link to a tweet where we have tens of GitHub repos that we can use for different tasks. Also, use and analyze the full post and folder repos that are given, and make sure you use them when they are needed.
>
> I don't have to tell you from next time, when something comes and there is the repo that I have provided. You can just directly use that and just inform me that I'm using that thing from here. That will help you a lot because they are created by professionals. I'm giving you [the source post](https://x.com/GaoShanZkk/status/2128040860269076676).

**Rules, markets and product diagram**

> Also, make sure you read all the proper rules and regulations that Ethglobal has. After reading, check our GitHub repo and make sure everything is and will be done with those guidelines.
>
> Why are we limiting to NVIDIA and Ethereum? We will have to use at least 5 currencies, and I think you know what will be our outcome after the plan.
>
> After all these checks, draw the simplest diagram and show it to me: how our end product will be working after all the development that we will do

**Sponsor integration brief**

> zIs Hedra a crucial part in our project? We are told it should be a very crucial part, and it should be utilized frequently, so make sure it's utilized very extensively. It's similar for all the sponsors. We have to use them very fruitfully along with our goal. Let's plan everything accordingly, and let's move to the next step in making our agent.

The team selected Hedera, Uniswap and ENS. The working policy, field results and remaining owner-dependent steps are in the [partner integration walkthrough](sponsor-agent.md).

The owner requested the next engineering stage use authentic operating data. The team moved data collection into the watcher and assigned independent verification to Saad.

The owner requested continued implementation with an ordered list of inputs to supply. The next release adds an audited report reader, local transaction authorization and reconciliation. Requirements are tracked in [operator setup](operator-setup.md).

Preserve further project prompts, specs and decisions as they are used. Each contributor should confirm the final inventory of event development materials before submission. [Event and AI attribution review](event-audit.md)
