import {defineConfig} from "@playwright/test"
export default defineConfig({
 testDir:"tests/e2e",timeout:70000,workers:1,expect:{timeout:13500},reporter:"list",
 use:{baseURL:"http://localhost:3000",channel:process.platform==="darwin"?"chrome":undefined,viewport:{width:1440,height:960},launchOptions:{args:["--use-fake-device-for-media-stream"]}}
})
