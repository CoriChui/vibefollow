import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ExtractedDataCard } from './extracted-data-card';
import type { ExtractedData } from '@/lib/api-replies';

describe('ExtractedDataCard', () => {
  describe('empty state', () => {
    it('shows empty message when extractedData is null', () => {
      render(<ExtractedDataCard extractedData={null} />);
      expect(screen.getByText(/no structured data extracted/i)).toBeInTheDocument();
    });

    it('shows empty message when extractedData is an empty object', () => {
      render(<ExtractedDataCard extractedData={{}} />);
      expect(screen.getByText(/no structured data extracted/i)).toBeInTheDocument();
    });

    it('shows empty message when all arrays are empty', () => {
      const data: ExtractedData = {
        meetingProposals: [],
        requestedFeatures: [],
        blockers: [],
        competitorMentions: [],
      };
      render(<ExtractedDataCard extractedData={data} />);
      expect(screen.getByText(/no structured data extracted/i)).toBeInTheDocument();
    });
  });

  describe('populated state', () => {
    it('renders meeting proposals', () => {
      render(
        <ExtractedDataCard
          extractedData={{ meetingProposals: ['Monday 10am', 'Wednesday 2pm'] }}
        />,
      );
      expect(screen.getByText('Monday 10am')).toBeInTheDocument();
      expect(screen.getByText('Wednesday 2pm')).toBeInTheDocument();
      expect(screen.getByText(/meeting proposals/i)).toBeInTheDocument();
    });

    it('renders requested features', () => {
      render(
        <ExtractedDataCard
          extractedData={{ requestedFeatures: ['SSO integration', 'Dark mode'] }}
        />,
      );
      expect(screen.getByText('SSO integration')).toBeInTheDocument();
      expect(screen.getByText('Dark mode')).toBeInTheDocument();
      expect(screen.getByText(/requested features/i)).toBeInTheDocument();
    });

    it('renders blockers', () => {
      render(<ExtractedDataCard extractedData={{ blockers: ['Budget approval needed'] }} />);
      expect(screen.getByText('Budget approval needed')).toBeInTheDocument();
      expect(screen.getByText(/blockers/i)).toBeInTheDocument();
    });

    it('renders competitor mentions', () => {
      render(
        <ExtractedDataCard extractedData={{ competitorMentions: ['Acme Corp', 'Rival Inc'] }} />,
      );
      expect(screen.getByText('Acme Corp')).toBeInTheDocument();
      expect(screen.getByText('Rival Inc')).toBeInTheDocument();
      expect(screen.getByText(/competitor mentions/i)).toBeInTheDocument();
    });

    it('skips empty sections and renders populated ones only', () => {
      render(
        <ExtractedDataCard
          extractedData={{
            meetingProposals: ['Thu 3pm'],
            requestedFeatures: [],
            blockers: [],
            competitorMentions: ['CompetitorX'],
          }}
        />,
      );
      expect(screen.getByText('Thu 3pm')).toBeInTheDocument();
      expect(screen.getByText('CompetitorX')).toBeInTheDocument();
      // Empty sections not rendered
      expect(screen.queryByText(/requested features/i)).toBeNull();
      expect(screen.queryByText(/blockers/i)).toBeNull();
    });

    it('renders all 4 sections when all are populated', () => {
      render(
        <ExtractedDataCard
          extractedData={{
            meetingProposals: ['Monday'],
            requestedFeatures: ['Feature A'],
            blockers: ['Budget'],
            competitorMentions: ['CompX'],
          }}
        />,
      );
      expect(screen.getByText(/meeting proposals/i)).toBeInTheDocument();
      expect(screen.getByText(/requested features/i)).toBeInTheDocument();
      expect(screen.getByText(/blockers/i)).toBeInTheDocument();
      expect(screen.getByText(/competitor mentions/i)).toBeInTheDocument();
    });
  });
});
