from __future__ import annotations
import timm
import torch
import torch.nn as nn
import torch.nn.functional as F
from torchvision import models

class BrainExpert(nn.Module):
    def __init__(self, num_classes: int = 4) -> None:
        super().__init__()
        self.backbone = timm.create_model(
            "efficientnet_b2",
            pretrained=False,
            num_classes=0,
            global_pool="avg",
        )
        self.fc = nn.Sequential(
            nn.Linear(1408, 512),
            nn.BatchNorm1d(512),
            nn.Hardswish(),
            nn.Dropout(p=0.4),
            nn.Linear(512, num_classes),
        )
    def forward(self, x):
        features = self.backbone(x)
        return self.fc(features)

class LungExpert(nn.Module):
    def __init__(self, num_classes: int = 5) -> None:
        super().__init__()
        backbone = models.densenet121(weights=None)
        backbone.classifier = nn.Identity()
        self.features = backbone.features
        self.head = nn.Sequential(
            nn.Linear(1024, 512),
            nn.BatchNorm1d(512),
            nn.ReLU(inplace=True),
            nn.Dropout(p=0.5),
            nn.Linear(512, num_classes),
        )
    def forward(self, x):
        features = self.features(x)
        features = F.relu(features, inplace=True)
        features = F.adaptive_avg_pool2d(features, (1, 1))
        features = torch.flatten(features, 1)
        return self.head(features)

class SkinExpert(nn.Module):
    def __init__(self, num_classes: int = 9) -> None:
        super().__init__()
        self.backbone = models.resnet50(weights=None)
        self.backbone.fc = nn.Identity()
        self.head = nn.Sequential(
            nn.Linear(2048, 512),
            nn.BatchNorm1d(512),
            nn.ReLU(inplace=True),
            nn.Dropout(p=0.5),
            nn.Linear(512, num_classes),
        )
    def forward(self, x):
        x = self.backbone.conv1(x)
        x = self.backbone.bn1(x)
        x = self.backbone.relu(x)
        x = self.backbone.maxpool(x)
        x = self.backbone.layer1(x)
        x = self.backbone.layer2(x)
        x = self.backbone.layer3(x)
        x = self.backbone.layer4(x)
        x = self.backbone.avgpool(x)
        features = torch.flatten(x, 1)
        return self.head(features)

class ECGExpert(nn.Module):
    def __init__(self, num_classes: int = 4) -> None:
        super().__init__()
        self.backbone = timm.create_model("efficientnet_b0", pretrained=False, num_classes=0)
        self.head = nn.Sequential(
            nn.Linear(1280, 512),
            nn.BatchNorm1d(512),
            nn.ReLU(),
            nn.Dropout(p=0.3),
            nn.Linear(512, num_classes),
        )
    def forward(self, x):
        features = self.backbone(x)
        return self.head(features)

class ModalityRouter(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.model = models.resnet34(weights=None)
        self.model.fc = nn.Linear(self.model.fc.in_features, 4)
    def forward(self, x):
        return self.model(x)
