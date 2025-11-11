import * as cdk from "aws-cdk-lib";
import * as rds from "aws-cdk-lib/aws-rds";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as lambdaNodejs from "aws-cdk-lib/aws-lambda-nodejs";
import { aws_apigateway as apigateway } from "aws-cdk-lib";
import { Construct } from "constructs";
import { join } from "path";

export class CartApiCdkStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const dbCredentialsSecret = new secretsmanager.Secret(
      this,
      "DBCredentials",
      {
        secretName: "MyRDSCredentials",
        generateSecretString: {
          secretStringTemplate: JSON.stringify({ username: "adminuser" }),
          generateStringKey: "password",
          excludePunctuation: true,
        },
      }
    );

    const vpc = new ec2.Vpc(this, "MyVPC", {
      maxAzs: 2,
      natGateways: 1,
      subnetConfiguration: [
        {
          cidrMask: 24,
          name: "Public",
          subnetType: ec2.SubnetType.PUBLIC,
        },
        {
          cidrMask: 24,
          name: "Private",
          subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS,
        },
        {
          cidrMask: 28,
          name: "Isolated",
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
        },
      ],
    });

    const lambdaSecurityGroup = new ec2.SecurityGroup(
      this,
      "LambdaSecurityGroup",
      {
        vpc,
        description: "Security group for Lambda function",
        allowAllOutbound: true,
      }
    );

    const rdsSecurityGroup = new ec2.SecurityGroup(
      this,
      "RDSSecurityGroup",
      {
        vpc,
        description: "Security group for RDS PostgreSQL instance",
        allowAllOutbound: false,
      }
    );

    rdsSecurityGroup.addIngressRule(
      lambdaSecurityGroup,
      ec2.Port.tcp(5432),
      "Allow Lambda to access PostgreSQL"
    );

    const dbInstance = new rds.DatabaseInstance(this, "RDSInstance", {
      engine: rds.DatabaseInstanceEngine.postgres({
        version: rds.PostgresEngineVersion.VER_16_3,
      }),
      instanceType: ec2.InstanceType.of(
        ec2.InstanceClass.BURSTABLE3,
        ec2.InstanceSize.MICRO
      ),
      vpc,
      vpcSubnets: { 
        subnetType: ec2.SubnetType.PUBLIC 
      },
      securityGroups: [rdsSecurityGroup],
      credentials: rds.Credentials.fromSecret(dbCredentialsSecret),
      databaseName: "cartdb",
      allocatedStorage: 20,
      storageType: rds.StorageType.GP3,
      maxAllocatedStorage: 100,
      multiAz: false,
      publiclyAccessible: false,
      backupRetention: cdk.Duration.days(7),
      deleteAutomatedBackups: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      deletionProtection: false,
      enablePerformanceInsights: false,
      autoMinorVersionUpgrade: true,
      allowMajorVersionUpgrade: false,
      parameterGroup: rds.ParameterGroup.fromParameterGroupName(
        this,
        "DefaultPostgresParameterGroup",
        "default.postgres16"
      ),
    });

    const nestLambda = new lambdaNodejs.NodejsFunction(this, "NestLambda", {
      runtime: lambda.Runtime.NODEJS_20_X,
      entry: join(
        __dirname,
        "..",
        "..",
        "nodejs-aws-cart-api",
        "dist",
        "lambda.js"
      ),
      handler: "handler",
      vpc,
      vpcSubnets: {
        subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS,
      },
      securityGroups: [lambdaSecurityGroup],
      allowPublicSubnet: false,
      timeout: cdk.Duration.seconds(30),
      environment: {
        DB_HOST: dbInstance.dbInstanceEndpointAddress,
        DB_PORT: dbInstance.dbInstanceEndpointPort,
        DB_SECRET_ARN: dbCredentialsSecret.secretArn,
        DB_NAME: "cartdb",
        DB_USE_SSL: "true",
      },
      bundling: {
        externalModules: [
          "@aws-sdk/*",
          "@smithy/*",
          "class-validator",
          "class-transformer",
          "@nestjs/websockets",
          "@nestjs/microservices",
        ],
      },
    });

    dbCredentialsSecret.grantRead(nestLambda);

    const api = new apigateway.RestApi(this, "NestApi", {
      restApiName: "Nest Service",
      description: "This service serves a Nest.js application.",
    });

    const getLambdaIntegration = new apigateway.LambdaIntegration(nestLambda);

    api.root.addProxy({
      defaultIntegration: getLambdaIntegration,
    });
  }
}
