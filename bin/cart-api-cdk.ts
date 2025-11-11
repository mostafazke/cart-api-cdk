#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { CartApiCdkStack } from "../lib/cart-api-cdk-stack";

const app = new cdk.App();

new CartApiCdkStack(app, "CartApiCdkStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
});
